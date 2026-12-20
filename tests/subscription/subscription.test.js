jest.mock("../../config/db", () => require("../helpers/prismaMock"));
jest.mock("../../config/razorpay", () => ({
  orders: { create: jest.fn() },
}));

const request = require("supertest");
const app = require("../../src/app");
const prisma = require("../../config/db");
const razorpay = require("../../config/razorpay");
const tokenFor = require("../helpers/token");

describe("Subscription routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.RAZORPAY_KEY_ID = "test-key-id";
    process.env.RAZORPAY_KEY_SECRET = "test-key-secret";
  });

  test("POST /api/subscriptions/create-order creates a payment order for a paid plan", async () => {
    prisma.plan.findUnique.mockResolvedValue({
      id: "plan-1",
      name: "PRO",
      price: 25.5,
      billingCycle: "MONTHLY",
      isActive: true,
    });
    prisma.payment.create.mockResolvedValue({
      id: "payment-record-1",
      receipt: "receipt-1",
    });
    prisma.payment.update.mockResolvedValue({});
    razorpay.orders.create.mockResolvedValue({
      id: "order-1",
      amount: 2550,
      currency: "INR",
    });

    const response = await request(app)
      .post("/api/subscriptions/create-order")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({ planId: "plan-1" });

    expect(response.statusCode).toBe(201);
    expect(response.body).toEqual({
      status: "success",
      message: "Order created successfully",
      data: {
        orderId: "order-1",
        amount: 2550,
        currency: "INR",
        plan: "PRO",
      },
    });
    expect(razorpay.orders.create).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 2550,
        currency: "INR",
        notes: { userId: "route-test-user", planId: "plan-1" },
      }),
    );
    expect(prisma.payment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 2550,
          billingCycle: "MONTHLY",
          status: "PENDING",
        }),
      }),
    );
  });

  test("POST /api/subscriptions/create-order rejects a missing plan ID", async () => {
    const response = await request(app)
      .post("/api/subscriptions/create-order")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({});

    expect(response.statusCode).toBe(400);
    expect(razorpay.orders.create).not.toHaveBeenCalled();
  });

  test.each(["ADMIN", "USER"])(
    "POST /api/subscriptions/create-order rejects plan upgrades for %s",
    async (role) => {
      const response = await request(app)
        .post("/api/subscriptions/create-order")
        .set("Authorization", `Bearer ${tokenFor(role)}`)
        .send({ planId: "plan-1" });

      expect(response.statusCode).toBe(403);
      expect(razorpay.orders.create).not.toHaveBeenCalled();
    },
  );
});
