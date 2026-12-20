jest.mock("../../config/db", () => require("../helpers/prismaMock"));

const request = require("supertest");
const app = require("../../src/app");
const prisma = require("../../config/db");

describe("Plan routes", () => {
  beforeEach(() => jest.clearAllMocks());

  test("GET /api/plans returns active plans without requiring authentication", async () => {
    const plans = [
      {
        id: "plan-1",
        name: "PRO",
        price: 100,
        billingCycle: "MONTHLY",
        maxProjects: 8,
        maxMembers: 10,
        maxTasks: 250,
        isActive: true,
      },
    ];
    prisma.plan.findMany.mockResolvedValue(plans);

    const response = await request(app).get("/api/plans");

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({
      status: "success",
      data: [
        {
          id: "plan-1",
          name: "PRO",
          price: 100,
          currency: "INR",
          billingCycle: "MONTHLY",
          duration: { value: 1, unit: "month" },
          features: [
            "8 projects",
            "10 members per project",
            "250 tasks",
          ],
          maxProjects: 8,
          maxMembers: 10,
          maxTasks: 250,
          limits: { projects: 8, membersPerProject: 10, tasks: 250 },
          isActive: true,
        },
      ],
    });
    expect(prisma.plan.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: { price: "asc" },
    });
  });
});
