const crypto = require("node:crypto");

const prisma = require("../../config/db");
const razorpay = require("../../config/razorpay");
const {
  PaymentServiceError,
  addBillingCycle,
} = require("./payment.utils");
const {
  runSerializable,
  serializeCurrentSubscription,
} = require("../subscription/subscription.service");

function assertPaymentConfiguration() {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new PaymentServiceError(
      503,
      "Razorpay payments are not configured.",
    );
  }
}

function assertSuperAdmin(user) {
  if (user?.role !== "SUPER_ADMIN") {
    throw new PaymentServiceError(
      403,
      "Only a SUPER_ADMIN can upgrade the workspace plan.",
    );
  }
}

function orderAmountInPaise(price) {
  const amount = Math.round(Number(price) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new PaymentServiceError(400, "The selected plan has an invalid price.");
  }
  return amount;
}

function isValidPaymentSignature(orderId, paymentId, signature) {
  const secret = process.env.RAZORPAY_KEY_SECRET;
  if (!secret || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest();
  const supplied = Buffer.from(signature, "hex");

  return (
    supplied.length === expected.length &&
    crypto.timingSafeEqual(supplied, expected)
  );
}

async function createPaymentOrder(user, planId) {
  if (!user?.id) {
    throw new PaymentServiceError(401, "Authentication is required.");
  }
  assertSuperAdmin(user);
  if (typeof planId !== "string" || !planId.trim()) {
    throw new PaymentServiceError(400, "planId is required.");
  }

  assertPaymentConfiguration();

  const plan = await prisma.plan.findUnique({
    where: { id: planId.trim() },
  });
  if (!plan || !plan.isActive) {
    throw new PaymentServiceError(404, "Active plan not found.");
  }
  if (plan.name === "FREE" || Number(plan.price) <= 0) {
    throw new PaymentServiceError(400, "The FREE plan does not require payment.");
  }

  const amount = orderAmountInPaise(plan.price);
  const payment = await prisma.payment.create({
    data: {
      userId: user.id,
      planId: plan.id,
      receipt: crypto.randomUUID(),
      amount,
      currency: "INR",
      billingCycle: plan.billingCycle,
      status: "PENDING",
    },
  });

  let order;
  try {
    order = await razorpay.orders.create({
      amount,
      currency: "INR",
      receipt: payment.receipt,
      notes: { userId: user.id, planId: plan.id },
    });
  } catch (error) {
    console.error("Razorpay order creation failed.", {
      code: error?.error?.code ?? error?.code,
      statusCode: error?.statusCode,
    });
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED" },
    });
    if (error?.statusCode === 401) {
      throw new PaymentServiceError(
        503,
        "Razorpay rejected the backend credentials. Check that the key ID and secret are a matching pair from the same Razorpay account and mode, then restart the backend.",
      );
    }
    throw new PaymentServiceError(502, "Unable to create a Razorpay order.");
  }

  if (
    !order?.id ||
    order.amount !== amount ||
    order.currency !== "INR"
  ) {
    await prisma.payment.update({
      where: { id: payment.id },
      data: { status: "FAILED" },
    });
    throw new PaymentServiceError(
      502,
      "Razorpay returned an invalid order response.",
    );
  }

  await prisma.payment.update({
    where: { id: payment.id },
    data: {
      razorpayOrderId: order.id,
      status: "CREATED",
    },
  });

  return {
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    keyId: process.env.RAZORPAY_KEY_ID,
    plan: plan.name,
    receipt: payment.receipt,
  };
}

function validateVerificationInput({ orderId, paymentId, signature }) {
  if (
    typeof orderId !== "string" ||
    !orderId.trim() ||
    orderId.length > 100 ||
    typeof paymentId !== "string" ||
    !paymentId.trim() ||
    paymentId.length > 100 ||
    typeof signature !== "string" ||
    !/^[a-f0-9]{64}$/i.test(signature)
  ) {
    throw new PaymentServiceError(
      400,
      "Valid razorpay_order_id, razorpay_payment_id, and razorpay_signature are required.",
    );
  }
}

async function markPaymentFailed(paymentRecord, paymentId) {
  await prisma.payment.updateMany({
    where: { id: paymentRecord.id, status: "CREATED" },
    data: {
      status: "FAILED",
      razorpayPaymentId: paymentId,
    },
  });
}

async function activateVerifiedPayment({
  userId,
  paymentRecordId,
  paymentId,
  signature,
}) {
  return runSerializable(async (tx) => {
    const paymentRecord = await tx.payment.findUnique({
      where: { id: paymentRecordId },
    });
    if (!paymentRecord || paymentRecord.userId !== userId) {
      throw new PaymentServiceError(404, "Payment order not found.");
    }

    if (paymentRecord.status === "PAID") {
      if (paymentRecord.razorpayPaymentId !== paymentId) {
        throw new PaymentServiceError(
          409,
          "This order has already been processed.",
        );
      }
      return { alreadyProcessed: true, paymentId };
    }
    if (paymentRecord.status !== "CREATED") {
      throw new PaymentServiceError(409, "This payment order is not payable.");
    }

    const duplicatePayment = await tx.payment.findUnique({
      where: { razorpayPaymentId: paymentId },
    });
    if (duplicatePayment && duplicatePayment.id !== paymentRecord.id) {
      throw new PaymentServiceError(
        409,
        "This payment has already been applied to another order.",
      );
    }

    const plan = await tx.plan.findUnique({
      where: { id: paymentRecord.planId },
    });
    if (!plan) {
      throw new PaymentServiceError(409, "The purchased plan is unavailable.");
    }

    const now = new Date();
    const current = await tx.subscription.findUnique({
      where: { userID: userId },
    });

    if (current) {
      const expired =
        current.status === "ACTIVE" &&
        current.endDate !== null &&
        current.endDate <= now;
      const replacingActive =
        current.status === "ACTIVE" && !expired;

      await tx.subscriptionHistory.create({
        data: {
          userId,
          planId: current.planId,
          paymentId: current.currentPaymentId,
          status: expired
            ? "EXPIRED"
            : replacingActive
              ? "CANCELLED"
              : current.status,
          startDate: current.startDate,
          endDate: replacingActive ? now : current.endDate ?? now,
        },
      });
    }

    const updatedPayment = await tx.payment.update({
      where: { id: paymentRecord.id },
      data: {
        status: "PAID",
        razorpayPaymentId: paymentId,
      },
    });
    const endDate = addBillingCycle(now, paymentRecord.billingCycle);
    const subscriptionData = {
      planId: plan.id,
      status: "ACTIVE",
      startDate: now,
      endDate,
      currentPaymentId: updatedPayment.id,
      razorpayOrderId: paymentRecord.razorpayOrderId,
      razorpayPaymentId: paymentId,
      razorpaySignature: signature,
    };
    const subscription = await tx.subscription.upsert({
      where: { userID: userId },
      create: {
        userID: userId,
        ...subscriptionData,
      },
      update: subscriptionData,
      include: { plan: true, currentPayment: true },
    });

    return {
      alreadyProcessed: false,
      paymentId,
      subscription: serializeCurrentSubscription(subscription),
    };
  });
}

async function verifyPayment(user, input) {
  if (!user?.id) {
    throw new PaymentServiceError(401, "Authentication is required.");
  }
  assertSuperAdmin(user);
  validateVerificationInput(input);
  assertPaymentConfiguration();

  const orderId = input.orderId.trim();
  const paymentId = input.paymentId.trim();
  const paymentRecord = await prisma.payment.findUnique({
    where: { razorpayOrderId: orderId },
  });

  if (!paymentRecord || paymentRecord.userId !== user.id) {
    throw new PaymentServiceError(404, "Payment order not found.");
  }
  if (
    !isValidPaymentSignature(
      orderId,
      paymentId,
      input.signature,
    )
  ) {
    throw new PaymentServiceError(400, "Invalid Razorpay payment signature.");
  }
  if (paymentRecord.status === "PAID") {
    if (paymentRecord.razorpayPaymentId !== paymentId) {
      throw new PaymentServiceError(
        409,
        "This order has already been processed.",
      );
    }
    return { alreadyProcessed: true, paymentId };
  }
  if (paymentRecord.status !== "CREATED") {
    throw new PaymentServiceError(409, "This payment order is not payable.");
  }

  let providerPayment;
  try {
    providerPayment = await razorpay.payments.fetch(paymentId);
  } catch (error) {
    console.error("Razorpay payment lookup failed.", {
      code: error?.error?.code ?? error?.code,
      statusCode: error?.statusCode,
    });
    throw new PaymentServiceError(
      502,
      "Unable to confirm the payment with Razorpay.",
    );
  }

  if (
    providerPayment.id !== paymentId ||
    providerPayment.order_id !== orderId ||
    providerPayment.amount !== paymentRecord.amount ||
    providerPayment.currency !== paymentRecord.currency
  ) {
    throw new PaymentServiceError(
      400,
      "Razorpay payment details do not match this order.",
    );
  }
  if (providerPayment.status === "failed") {
    await markPaymentFailed(paymentRecord, paymentId);
    throw new PaymentServiceError(402, "The Razorpay payment failed.");
  }
  if (providerPayment.status !== "captured") {
    throw new PaymentServiceError(409, "The Razorpay payment is not captured.");
  }

  try {
    return await activateVerifiedPayment({
      userId: user.id,
      paymentRecordId: paymentRecord.id,
      paymentId,
      signature: input.signature,
    });
  } catch (error) {
    if (error.code === "P2002") {
      throw new PaymentServiceError(
        409,
        "This payment has already been processed.",
      );
    }
    throw error;
  }
}

async function getPaymentHistory(userId, page, limit) {
  const skip = (page - 1) * limit;
  if (!Number.isSafeInteger(skip)) {
    throw new PaymentServiceError(400, "Invalid pagination values.");
  }

  const [payments, total] = await Promise.all([
    prisma.payment.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
      include: { plan: { select: { name: true } } },
    }),
    prisma.payment.count({ where: { userId } }),
  ]);

  return {
    data: payments.map((payment) => ({
      orderId: payment.razorpayOrderId,
      paymentId: payment.razorpayPaymentId,
      amount: payment.amount,
      currency: payment.currency,
      status: payment.status,
      plan: payment.plan.name,
      date: payment.createdAt,
    })),
    meta: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

module.exports = {
  PaymentServiceError,
  createPaymentOrder,
  getPaymentHistory,
  isValidPaymentSignature,
  orderAmountInPaise,
  verifyPayment,
};
