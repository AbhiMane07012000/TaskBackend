jest.mock("../../config/db", () => require("../helpers/prismaMock"));
jest.mock("../../config/ai", () => ({ generateContent: jest.fn() }));
jest.mock("../../utils/mailer", () => ({ sendEmail: jest.fn() }));
jest.mock("../../src/notification/notification.service", () => ({
  createNotification: jest.fn(),
}));

const request = require("supertest");
const app = require("../../src/app");
const prisma = require("../../config/db");
const { generateContent } = require("../../config/ai");
const { sendEmail } = require("../../utils/mailer");
const tokenFor = require("../helpers/token");

describe("Project routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    sendEmail.mockResolvedValue({});
    prisma.plan.findUnique.mockResolvedValue({
      id: "go-plan",
      name: "GO",
      isActive: true,
    });
    prisma.subscription.findUnique.mockResolvedValue({
      status: "ACTIVE",
      endDate: null,
      plan: { maxProjects: -1, maxMembers: -1, maxTasks: -1 },
    });
    prisma.project.count.mockResolvedValue(0);
    prisma.projectUser.count.mockResolvedValue(0);
  });

  test("POST /api/projects creates a project for a super admin", async () => {
    prisma.project.create.mockResolvedValue({ id: "project-1", name: "Project" });

    const response = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({ name: "Project", description: "A project" });

    expect(response.statusCode).toBe(201);
    expect(response.body.id).toBe("project-1");
  });

  test("POST /api/projects enforces the owner's project plan limit", async () => {
    prisma.subscription.findUnique.mockResolvedValue({
      status: "ACTIVE",
      endDate: null,
      plan: { maxProjects: 1, maxMembers: 5, maxTasks: 50 },
    });
    prisma.project.count.mockResolvedValue(1);

    const response = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({ name: "Over limit" });

    expect(response.statusCode).toBe(403);
    expect(response.body.message).toMatch(/projects/);
    expect(prisma.project.create).not.toHaveBeenCalled();
  });

  test("POST /api/projects rejects regular users", async () => {
    const response = await request(app)
      .post("/api/projects")
      .set("Authorization", `Bearer ${tokenFor("USER")}`)
      .send({ name: "Project" });

    expect(response.statusCode).toBe(403);
  });

  test("GET /api/projects lists projects", async () => {
    prisma.project.findMany.mockResolvedValue([{ id: "project-1" }]);

    const response = await request(app)
      .get("/api/projects")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual([{ id: "project-1" }]);
    expect(prisma.project.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          { createdById: "route-test-user" },
          { users: { some: { userId: "route-test-user" } } },
        ],
      },
      orderBy: { createdAt: "desc" },
    });
  });

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/projects lists all projects for %s",
    async (role) => {
      prisma.project.findMany.mockResolvedValue([
        {
          id: "project-1",
          name: "Another super admin's project",
          createdById: "another-super-admin",
        },
      ]);

      const response = await request(app)
        .get("/api/projects")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body[0].createdById).toBe("another-super-admin");
      expect(prisma.project.findMany).toHaveBeenCalledWith({
        where: {},
        orderBy: { createdAt: "desc" },
      });
    },
  );

  test("GET /api/projects/:id lists a project for its member", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "project-owner",
    });
    prisma.projectUser.findUnique.mockResolvedValue({
      projectId: "project-1",
      userId: "route-test-user",
    });

    const response = await request(app)
      .get("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.id).toBe("project-1");
    expect(prisma.projectUser.findUnique).toHaveBeenCalledWith({
      where: {
        projectId_userId: {
          projectId: "project-1",
          userId: "route-test-user",
        },
      },
    });
  });

  test("GET /api/projects/:id denies users who are not project members", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "project-owner",
    });
    prisma.projectUser.findUnique.mockResolvedValue(null);

    const response = await request(app)
      .get("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(403);
  });

  test("GET /api/projects/:id returns a project owned by the user", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "route-test-user",
    });

    const response = await request(app)
      .get("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.id).toBe("project-1");
  });

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/projects/:id is available to %s for another user's project",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({
        id: "project-1",
        createdById: "someone-else",
      });

      const response = await request(app)
        .get("/api/projects/project-1")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body.id).toBe("project-1");
    },
  );

  test("POST /api/projects/:id/users reports email delivery failure after assignment", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      name: "Project",
      createdById: "someone-else",
    });
    prisma.user.findUnique.mockResolvedValue({
      id: "user-2",
      email: "user@example.com",
      username: "user2",
    });
    prisma.projectUser.findUnique.mockResolvedValue(null);
    prisma.projectUser.create.mockResolvedValue({});
    sendEmail.mockRejectedValue(new Error("SendGrid unavailable"));

    const response = await request(app)
      .post("/api/projects/project-1/users")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe("User added to project successfully.");
    expect(response.body.warnings).toContain(
      "The assignment email could not be sent.",
    );
    expect(prisma.projectUser.create).toHaveBeenCalledTimes(1);
  });

  test("POST /api/projects/:id/users enforces the project owner's member limit", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      name: "Project",
      createdById: "project-owner",
    });
    prisma.user.findUnique.mockResolvedValue({
      id: "user-2",
      email: "user@example.com",
      username: "user2",
    });
    prisma.projectUser.findUnique.mockResolvedValue(null);
    prisma.projectUser.count.mockResolvedValue(1);
    prisma.subscription.findUnique.mockResolvedValue({
      status: "ACTIVE",
      endDate: null,
      plan: { maxProjects: 3, maxMembers: 2, maxTasks: 50 },
    });

    const response = await request(app)
      .post("/api/projects/project-1/users")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(403);
    expect(response.body.message).toMatch(/members per project/);
    expect(prisma.projectUser.create).not.toHaveBeenCalled();
  });

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "PATCH /api/projects/:id updates a project for %s",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({
        id: "project-1",
        createdById: "someone-else",
      });
      prisma.project.update.mockResolvedValue({
        id: "project-1",
        name: "Updated",
      });

      const response = await request(app)
        .patch("/api/projects/project-1")
        .set("Authorization", `Bearer ${tokenFor(role)}`)
        .send({ name: "Updated" });

      expect(response.statusCode).toBe(200);
      expect(response.body.name).toBe("Updated");
    },
  );

  test("PATCH /api/projects/:id allows the project creator", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "project-owner",
    });
    prisma.project.update.mockResolvedValue({
      id: "project-1",
      name: "Updated",
    });

    const response = await request(app)
      .patch("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor("USER", "project-owner")}`)
      .send({ name: "Updated" });

    expect(response.statusCode).toBe(200);
  });

  test("PATCH /api/projects/:id rejects users who are not the creator", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "someone-else",
    });

    const response = await request(app)
      .patch("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor("USER")}`)
      .send({ name: "Updated" });

    expect(response.statusCode).toBe(403);
  });

  test("DELETE /api/projects/:id deletes a project for a super admin", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "someone-else",
    });
    prisma.project.delete.mockResolvedValue({});

    const response = await request(app)
      .delete("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`);

    expect(response.statusCode).toBe(204);
    expect(prisma.project.delete).toHaveBeenCalledWith({
      where: { id: "project-1" },
    });
  });

  test("DELETE /api/projects/:id rejects admins", async () => {
    const response = await request(app)
      .delete("/api/projects/project-1")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`);

    expect(response.statusCode).toBe(403);
  });

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/projects/:id/users is available to %s",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({
        id: "project-1",
        createdById: "someone-else",
      });
      prisma.projectUser.findMany.mockResolvedValue([
        { user: { id: "user-2", username: "user2" } },
      ]);

      const response = await request(app)
        .get("/api/projects/project-1/users")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual([{ id: "user-2", username: "user2" }]);
      expect(prisma.projectUser.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          include: {
            user: {
              select: expect.objectContaining({ username: true }),
            },
          },
        }),
      );
    },
  );

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "POST /api/projects/:id/users adds a user for %s",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({
        id: "project-1",
        name: "Project",
        createdById: "someone-else",
      });
      prisma.user.findUnique.mockResolvedValue({
        id: "user-2",
        email: "user@example.com",
        username: "user2",
      });
      prisma.projectUser.findUnique.mockResolvedValue(null);
      prisma.projectUser.create.mockResolvedValue({});

      const response = await request(app)
        .post("/api/projects/project-1/users")
        .set("Authorization", `Bearer ${tokenFor(role)}`)
        .send({ userId: "user-2" });

      expect(response.statusCode).toBe(200);
      expect(response.body.message).toBe("User added to project successfully.");
    },
  );

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "DELETE /api/projects/:id/users removes a user for %s",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({ id: "project-1" });
      prisma.user.findUnique.mockResolvedValue({ id: "user-2" });
      prisma.projectUser.findUnique.mockResolvedValue({
        projectId: "project-1",
        userId: "user-2",
      });
      prisma.projectUser.delete.mockResolvedValue({});

      const response = await request(app)
        .delete("/api/projects/project-1/users")
        .set("Authorization", `Bearer ${tokenFor(role)}`)
        .send({ userId: "user-2" });

      expect(response.statusCode).toBe(200);
      expect(response.body.message).toBe(
        "User removed from project successfully.",
      );
    },
  );

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/projects/:id/tasks/suggestions works for %s",
    async (role) => {
      prisma.project.findUnique.mockResolvedValue({
        id: "project-1",
        description: "A project description",
      });
      generateContent.mockResolvedValue("Suggested tasks");

      const response = await request(app)
        .get("/api/projects/project-1/tasks/suggestions")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body).toEqual({
        status: "success",
        data: "Suggested tasks",
      });
    },
  );

  test("POST /api/projects/:id/users rejects regular users", async () => {
    const response = await request(app)
      .post("/api/projects/project-1/users")
      .set("Authorization", `Bearer ${tokenFor("USER")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(403);
  });

  test("DELETE /api/projects/:id/users rejects regular users", async () => {
    const response = await request(app)
      .delete("/api/projects/project-1/users")
      .set("Authorization", `Bearer ${tokenFor("USER")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(403);
  });
});
