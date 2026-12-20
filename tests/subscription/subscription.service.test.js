jest.mock("../../config/db", () => require("../helpers/prismaMock"));

const prisma = require("../../config/db");
const { ensureCurrentSubscription } = require("../../src/subscription/subscription.service");

const goPlan = {
  id: "go-plan",
  name: "GO",
  price: 0,
  billingCycle: "MONTHLY",
  maxProjects: 3,
  maxMembers: 5,
  maxTasks: 50,
  isActive: true,
};

describe("Subscription service", () => {
  beforeEach(() => jest.clearAllMocks());

  test("moves an expired subscription to GO and records its history", async () => {
    const expiredAt = new Date(Date.now() - 1000);
    const paidSubscription = {
      id: "subscription-1",
      userID: "user-1",
      planId: "pro-plan",
      currentPaymentId: "payment-1",
      status: "ACTIVE",
      startDate: new Date(Date.now() - 86400000),
      endDate: expiredAt,
    };
    const goSubscription = {
      ...paidSubscription,
      planId: goPlan.id,
      currentPaymentId: null,
      status: "ACTIVE",
      endDate: null,
      plan: goPlan,
      currentPayment: null,
    };
    prisma.plan.findUnique.mockResolvedValue(goPlan);
    prisma.subscription.findUnique.mockResolvedValue(paidSubscription);
    prisma.subscription.update.mockResolvedValue(goSubscription);
    prisma.subscriptionHistory.create.mockResolvedValue({});

    const result = await ensureCurrentSubscription("user-1");

    expect(result.plan).toBe(goPlan);
    expect(prisma.subscriptionHistory.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "user-1",
        planId: "pro-plan",
        paymentId: "payment-1",
        status: "EXPIRED",
        endDate: expiredAt,
      }),
    });
    expect(prisma.subscription.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userID: "user-1" },
        data: expect.objectContaining({
          planId: goPlan.id,
          status: "ACTIVE",
          endDate: null,
          currentPaymentId: null,
        }),
      }),
    );
  });

  test("creates a GO subscription when the user has none", async () => {
    const newSubscription = {
      id: "subscription-2",
      status: "ACTIVE",
      plan: goPlan,
      currentPayment: null,
    };
    prisma.plan.findUnique.mockResolvedValue(goPlan);
    prisma.subscription.findUnique.mockResolvedValue(null);
    prisma.subscription.upsert.mockResolvedValue(newSubscription);

    const result = await ensureCurrentSubscription("user-2");

    expect(result.plan).toBe(goPlan);
    expect(prisma.subscription.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userID: "user-2" },
        create: expect.objectContaining({
          userID: "user-2",
          planId: goPlan.id,
          status: "ACTIVE",
        }),
      }),
    );
  });
});
