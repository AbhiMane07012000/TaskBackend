const prisma = require("../../config/db");
const { serializePlan } = require("../plan/plan.service");

class SubscriptionServiceError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.name = "SubscriptionServiceError";
    this.statusCode = statusCode;
  }
}

async function runSerializable(work) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: "Serializable",
      });
    } catch (error) {
      if (error.code !== "P2034" || attempt === 2) throw error;
    }
  }
}

async function ensureCurrentSubscription(userId) {
  return runSerializable(async (tx) => {
    const now = new Date();
    const goPlan = await tx.plan.findUnique({
      where: { name: "GO" },
    });

    if (!goPlan || !goPlan.isActive) {
      throw new SubscriptionServiceError(
        503,
        "The GO plan is not available.",
      );
    }

    const current = await tx.subscription.findUnique({
      where: { userID: userId },
      include: { plan: true, currentPayment: true },
    });

    if (
      current?.status === "ACTIVE" &&
      (!current.endDate || current.endDate > now)
    ) {
      return current;
    }

    if (current) {
      const expired =
        current.status === "ACTIVE" &&
        current.endDate !== null &&
        current.endDate <= now;
      await tx.subscriptionHistory.create({
        data: {
          userId,
          planId: current.planId,
          paymentId: current.currentPaymentId,
          status: expired ? "EXPIRED" : current.status,
          startDate: current.startDate,
          endDate: current.endDate ?? now,
        },
      });
    }

    const subscriptionData = {
      planId: goPlan.id,
      status: "ACTIVE",
      startDate: now,
      endDate: null,
      currentPaymentId: null,
      razorpayOrderId: null,
      razorpayPaymentId: null,
      razorpaySignature: null,
    };

    if (current) {
      return tx.subscription.update({
        where: { userID: userId },
        data: subscriptionData,
        include: { plan: true, currentPayment: true },
      });
    }

    return tx.subscription.upsert({
      where: { userID: userId },
      create: {
        userID: userId,
        ...subscriptionData,
      },
      update: {},
      include: { plan: true, currentPayment: true },
    });
  });
}

function remainingDays(endDate, now = new Date()) {
  if (!endDate) return null;
  return Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / 86400000));
}

function serializeCurrentSubscription(subscription) {
  return {
    id: subscription.id,
    status: subscription.status,
    startDate: subscription.startDate,
    endDate: subscription.endDate,
    remainingDays: remainingDays(subscription.endDate),
    paymentStatus: subscription.currentPayment?.status ?? "NOT_REQUIRED",
    plan: serializePlan(subscription.plan),
  };
}

async function getCurrentSubscription(userId) {
  const subscription = await ensureCurrentSubscription(userId);
  return serializeCurrentSubscription(subscription);
}

async function getPlanForUser(userId) {
  const subscription = await ensureCurrentSubscription(userId);
  return subscription.plan;
}

module.exports = {
  SubscriptionServiceError,
  ensureCurrentSubscription,
  getCurrentSubscription,
  getPlanForUser,
  remainingDays,
  runSerializable,
  serializeCurrentSubscription,
};
