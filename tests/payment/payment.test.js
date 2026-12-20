jest.mock("../../config/db", () => require("../helpers/prismaMock"));
jest.mock("../../config/razorpay", () => ({
  orders: { create: jest.fn() },
  payments: { fetch: jest.fn() },
}));

const crypto = require("node:crypto");
const request = require("supertest");
const app = require("../../src/app");
const prisma = require("../../config/db");
const razorpay = require("../../config/razorpay");
const tokenFor = require("../helpers/token");

const plan = {
  id: "plan-pro",
  name: "PRO",
  price: 25.5,
  billingCycle: "MONTHLY",
  maxProjects: 8,
  maxMembers: 10,
  maxTasks: 250,
  isActive: true,
};

const paymentRecord = {
  id: "payment-record-1",
  userId: "route-test-user",
  planId: plan.id,
  razorpayOrderId: "order-1",
  amount: 2550,
  currency: "INR",
  billingCycle: "MONTHLY",
  status: "CREATED",
};

function signatureFor(orderId, paymentId) {
  return crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

describe("Payment routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RAZORPAY_KEY_ID = "test-key-id";
    process.env.RAZORPAY_KEY_SECRET = "test-key-secret";
  });

  test("creates an order using the database plan price and persists it", async () => {
    prisma.plan.findUnique.mockResolvedValue(plan);
    prisma.payment.create.mockResolvedValue({
      id: paymentRecord.id,
      receipt: "receipt-1",
    });
    prisma.payment.update.mockResolvedValue({});
    razorpay.orders.create.mockResolvedValue({
      id: "order-1",
      amount: 2550,
      currency: "INR",
    });

    const response = await request(app)
      .post("/api/payments/create-order")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({ planId: plan.id, amount: 1 });

    expect(response.statusCode).toBe(201);
    expect(response.body.data).toMatchObject({
      orderId: "order-1",
      amount: 2550,
      currency: "INR",
      keyId: "test-key-id",
      plan: "PRO",
    });
    expect(response.body.data).not.toHaveProperty("keySecret");
    expect(razorpay.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 2550 }),
    );
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "route-test-user",
          planId: plan.id,
          amount: 2550,
          status: "PENDING",
        }),
      }),
    );
  });

  test("explains rejected Razorpay credentials without exposing provider details", async () => {
    prisma.plan.findUnique.mockResolvedValue(plan);
    prisma.payment.create.mockResolvedValue({
      id: paymentRecord.id,
      receipt: "receipt-1",
    });
    prisma.payment.update.mockResolvedValue({});
    razorpay.orders.create.mockRejectedValue({
      statusCode: 401,
      error: { code: "BAD_REQUEST_ERROR" },
    });

    const response = await request(app)
      .post("/api/payments/create-order")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({ planId: plan.id });

    expect(response.statusCode).toBe(503);
    expect(response.body.message).toMatch(
      /key ID and secret are a matching pair/,
    );
    expect(response.body.message).not.toContain("BAD_REQUEST_ERROR");
    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: paymentRecord.id },
      data: { status: "FAILED" },
    });
  });

  test.each(["ADMIN", "USER"])(
    "rejects plan upgrades for %s",
    async (role) => {
      const response = await request(app)
        .post("/api/payments/create-order")
        .set("Authorization", `Bearer ${tokenFor(role)}`)
        .send({ planId: plan.id });

      expect(response.statusCode).toBe(403);
      expect(response.body.message).toMatch(/Only a SUPER_ADMIN/);
      expect(prisma.plan.findUnique).not.toHaveBeenCalled();
      expect(razorpay.orders.create).not.toHaveBeenCalled();
    },
  );

  test("rejects a bad signature without querying Razorpay", async () => {
    prisma.payment.findUnique.mockResolvedValue(paymentRecord);

    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: "payment-1",
        razorpay_signature: "f".repeat(64),
      });

    expect(response.statusCode).toBe(400);
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
  });

  test("activates a subscription only after signature and captured status verification", async () => {
    const paymentId = "payment-1";
    const signature = signatureFor("order-1", paymentId);
    prisma.payment.findUnique
      .mockResolvedValueOnce(paymentRecord)
      .mockResolvedValueOnce(paymentRecord)
      .mockResolvedValueOnce(null);
    prisma.plan.findUnique.mockResolvedValue(plan);
    prisma.payment.update.mockResolvedValue({
      ...paymentRecord,
      status: "PAID",
      razorpayPaymentId: paymentId,
    });
    prisma.subscription.findUnique.mockResolvedValue(null);
    prisma.subscription.upsert.mockResolvedValue({
      id: "subscription-1",
      status: "ACTIVE",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-02-01T00:00:00.000Z"),
      plan,
      currentPayment: { status: "PAID" },
    });
    razorpay.payments.fetch.mockResolvedValue({
      id: paymentId,
      order_id: "order-1",
      amount: 2550,
      currency: "INR",
      status: "captured",
    });

    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: paymentId,
        razorpay_signature: signature,
      });

    expect(response.statusCode).toBe(200);
    expect(response.body.data.subscription.plan.name).toBe("PRO");
    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userID: "route-test-user" },
        create: expect.objectContaining({ status: "ACTIVE" }),
      }),
    );
  });

  test("does not activate a payment that is not captured", async () => {
    const paymentId = "payment-1";
    prisma.payment.findUnique.mockResolvedValue(paymentRecord);
    razorpay.payments.fetch.mockResolvedValue({
      id: paymentId,
      order_id: "order-1",
      amount: 2550,
      currency: "INR",
      status: "authorized",
    });

    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: paymentId,
        razorpay_signature: signatureFor("order-1", paymentId),
      });

    expect(response.statusCode).toBe(409);
    expect(prisma.subscription.upsert).not.toHaveBeenCalled();
  });

  test("returns an idempotent success for an already activated payment", async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...paymentRecord,
      status: "PAID",
      razorpayPaymentId: "payment-1",
    });

    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: "payment-1",
        razorpay_signature: signatureFor("order-1", "payment-1"),
      });

    expect(response.statusCode).toBe(200);
    expect(response.body.data.alreadyProcessed).toBe(true);
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
  });

  test("does not allow one user to verify another user's order", async () => {
    prisma.payment.findUnique.mockResolvedValue({
      ...paymentRecord,
      userId: "different-user",
    });

    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: "payment-1",
        razorpay_signature: signatureFor("order-1", "payment-1"),
      });

    expect(response.statusCode).toBe(404);
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
  });

  test("does not allow non-super-admins to verify and activate subscriptions", async () => {
    const response = await request(app)
      .post("/api/payments/verify")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({
        razorpay_order_id: "order-1",
        razorpay_payment_id: "payment-1",
        razorpay_signature: signatureFor("order-1", "payment-1"),
      });

    expect(response.statusCode).toBe(403);
    expect(prisma.payment.findUnique).not.toHaveBeenCalled();
    expect(razorpay.payments.fetch).not.toHaveBeenCalled();
  });

  test("returns payment history scoped to the authenticated user", async () => {
    prisma.payment.findMany.mockResolvedValue([
      {
        razorpayOrderId: "order-1",
        razorpayPaymentId: "payment-1",
        amount: 2550,
        currency: "INR",
        status: "PAID",
        plan: { name: "PRO" },
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    ]);
    prisma.payment.count.mockResolvedValue(1);

    const response = await request(app)
      .get("/api/payments/history?page=1&limit=10")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.meta).toMatchObject({
      page: 1,
      limit: 10,
      total: 1,
    });
    expect(prisma.payment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "route-test-user" },
        skip: 0,
        take: 10,
      }),
    );
    expect(prisma.payment.count).toHaveBeenCalledWith({
      where: { userId: "route-test-user" },
    });
  });

  test("rejects invalid payment-history pagination", async () => {
    const response = await request(app)
      .get("/api/payments/history?limit=101")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(400);
    expect(prisma.payment.findMany).not.toHaveBeenCalled();
  });
});
