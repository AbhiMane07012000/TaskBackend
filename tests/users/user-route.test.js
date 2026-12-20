jest.mock("../../config/db", () => require("../helpers/prismaMock"));

const request = require("supertest");
const app = require("../../src/app");
const prisma = require("../../config/db");
const tokenFor = require("../helpers/token");

describe("User directory route", () => {
  beforeEach(() => jest.clearAllMocks());

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/users returns assignable user profiles for %s",
    async (role) => {
      prisma.user.findMany.mockResolvedValue([
        {
          id: "user-1",
          username: "user1",
          email: "user@example.com",
          role: "USER",
        },
      ]);
      prisma.user.count.mockResolvedValue(1);

      const response = await request(app)
        .get("/api/users?page=1&limit=20")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body.data).toEqual([
        {
          id: "user-1",
          username: "user1",
          email: "user@example.com",
          role: "USER",
        },
      ]);
      expect(prisma.user.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: {
            id: true,
            username: true,
            email: true,
            role: true,
          },
        }),
      );
    },
  );

  test("GET /api/users rejects regular users", async () => {
    const response = await request(app)
      .get("/api/users")
      .set("Authorization", `Bearer ${tokenFor("USER")}`);

    expect(response.statusCode).toBe(403);
    expect(prisma.user.findMany).not.toHaveBeenCalled();
  });
});
