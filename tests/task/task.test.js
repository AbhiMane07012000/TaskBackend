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
const { createNotification } = require("../../src/notification/notification.service");
const tokenFor = require("../helpers/token");

describe("Task routes", () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
    prisma.task.count.mockResolvedValue(0);
  });

  test("POST /api/tasks creates a task for an authorized admin", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "route-test-user",
    });
    prisma.task.create.mockResolvedValue({ id: "task-1", title: "Test task" });

    const response = await request(app)
      .post("/api/tasks")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({
        title: "Test task",
        description: "Task description",
        projectId: "project-1",
      });

    expect(response.statusCode).toBe(201);
    expect(response.body.id).toBe("task-1");
  });

  test("POST /api/tasks allows an authorized project member to create a task", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "project-owner",
    });
    prisma.projectUser.findUnique.mockResolvedValue({
      projectId: "project-1",
      userId: "route-test-user",
    });
    prisma.task.create.mockResolvedValue({ id: "task-1", title: "Test task" });

    const response = await request(app)
      .post("/api/tasks")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`)
      .send({
        title: "Test task",
        description: "Task description",
        projectId: "project-1",
      });

    expect(response.statusCode).toBe(201);
    expect(prisma.projectUser.findUnique).toHaveBeenCalledWith({
      where: {
        projectId_userId: {
          projectId: "project-1",
          userId: "route-test-user",
        },
      },
    });
  });

  test("POST /api/tasks enforces the project owner's task limit", async () => {
    prisma.project.findUnique.mockResolvedValue({
      id: "project-1",
      createdById: "project-owner",
    });
    prisma.subscription.findUnique.mockResolvedValue({
      status: "ACTIVE",
      endDate: null,
      plan: { maxProjects: 3, maxMembers: 5, maxTasks: 1 },
    });
    prisma.task.count.mockResolvedValue(1);

    const response = await request(app)
      .post("/api/tasks")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({
        title: "Over limit",
        description: "Task description",
        projectId: "project-1",
      });

    expect(response.statusCode).toBe(403);
    expect(response.body.message).toMatch(/tasks/);
    expect(prisma.task.create).not.toHaveBeenCalled();
  });

  test("GET /api/tasks lists tasks", async () => {
    prisma.task.findMany.mockResolvedValue([{ id: "task-1" }]);

    const response = await request(app)
      .get("/api/tasks")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual([{ id: "task-1" }]);
    expect(prisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { createdById: "route-test-user" },
            {
              project: {
                is: {
                  OR: [
                    { createdById: "route-test-user" },
                    { users: { some: { userId: "route-test-user" } } },
                  ],
                },
              },
            },
            { TaskUsers: { some: { userId: "route-test-user" } } },
          ],
        },
      }),
    );
  });

  test.each(["ADMIN", "SUPER_ADMIN"])(
    "GET /api/tasks includes tasks from other project owners for %s",
    async (role) => {
      prisma.task.findMany.mockResolvedValue([
        {
          id: "task-from-other-owner",
          createdById: "another-super-admin",
          projectId: "another-project",
        },
      ]);

      const response = await request(app)
        .get("/api/tasks")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(200);
      expect(response.body[0].createdById).toBe("another-super-admin");
      expect(prisma.task.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: {} }),
      );
    },
  );

  test("GET /api/tasks/:id returns a task owned by the user", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "route-test-user",
    });

    const response = await request(app)
      .get("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.id).toBe("task-1");
  });

  test("GET /api/tasks/:id returns a task assigned to the user", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "another-user",
      projectId: "project-1",
    });
    prisma.project.findUnique.mockResolvedValue({
      createdById: "project-owner",
    });
    prisma.projectUser.findUnique.mockResolvedValue(null);
    prisma.taskUser.findUnique.mockResolvedValue({
      taskId: "task-1",
      userId: "route-test-user",
    });

    const response = await request(app)
      .get("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.id).toBe("task-1");
  });

  test("PATCH /api/tasks/:id updates a task", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      status: "PENDING",
      createdById: "route-test-user",
    });
    prisma.task.update.mockResolvedValue({ id: "task-1", title: "Changed" });

    const response = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ title: "Changed" });

    expect(response.statusCode).toBe(200);
    expect(response.body.title).toBe("Changed");
  });

  test("PATCH /api/tasks/:id notifies assignees when status changes", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      status: "PENDING",
      createdById: "route-test-user",
    });
    prisma.task.update.mockResolvedValue({ id: "task-1", title: "Test task" });
    prisma.taskUser.findMany.mockResolvedValue([{ userId: "user-2" }]);

    const response = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ status: "COMPLETED" });

    expect(response.statusCode).toBe(200);
    expect(prisma.taskUser.findMany).toHaveBeenCalledWith({
      where: { taskId: "task-1" },
    });
    expect(createNotification).toHaveBeenCalledWith(
      "user-2",
      "TASK_UPDATED",
      'Task "Test task" status has been updated.',
    );
  });

  test("PATCH /api/tasks/:id reports notification failures after updating status", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      status: "PENDING",
      createdById: "route-test-user",
    });
    prisma.task.update.mockResolvedValue({
      id: "task-1",
      title: "Test task",
      status: "COMPLETED",
    });
    prisma.taskUser.findMany.mockResolvedValue([{ userId: "user-2" }]);
    createNotification.mockRejectedValueOnce(new Error("Notification unavailable"));

    const response = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ status: "COMPLETED" });

    expect(response.statusCode).toBe(200);
    expect(response.body.status).toBe("COMPLETED");
    expect(response.body.warnings).toContain(
      "Task updated, but one or more notifications could not be sent.",
    );
  });

  test("PATCH /api/tasks/:id denies unrelated users", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      status: "PENDING",
      createdById: "another-user",
    });
    prisma.taskUser.findUnique.mockResolvedValue(null);

    const response = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ title: "Changed" });

    expect(response.statusCode).toBe(403);
    expect(prisma.task.update).not.toHaveBeenCalled();
  });

  test("PATCH /api/tasks/:id lets assignees update status but not task details", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      status: "PENDING",
      createdById: "another-user",
    });
    prisma.taskUser.findUnique.mockResolvedValue({
      taskId: "task-1",
      userId: "route-test-user",
    });
    prisma.taskUser.findMany.mockResolvedValue([]);
    prisma.task.update.mockResolvedValue({
      id: "task-1",
      status: "IN_PROGRESS",
      title: "Test task",
    });

    const response = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ status: "IN_PROGRESS" });

    expect(response.statusCode).toBe(200);
    expect(prisma.task.update).toHaveBeenCalledWith({
      where: { id: "task-1" },
      data: { status: "IN_PROGRESS" },
    });

    prisma.taskUser.findUnique.mockResolvedValue({
      taskId: "task-1",
      userId: "route-test-user",
    });

    const deniedResponse = await request(app)
      .patch("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor()}`)
      .send({ title: "Changed" });

    expect(deniedResponse.statusCode).toBe(403);
  });

  test("DELETE /api/tasks/:id deletes a task for a super admin", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "route-test-user",
    });
    prisma.comment.deleteMany.mockResolvedValue({ count: 1 });
    prisma.taskUser.deleteMany.mockResolvedValue({ count: 1 });
    prisma.task.delete.mockResolvedValue({});

    const response = await request(app)
      .delete("/api/tasks/task-1")
      .set("Authorization", `Bearer ${tokenFor("SUPER_ADMIN")}`);

    expect(response.statusCode).toBe(204);
    expect(prisma.comment.deleteMany).toHaveBeenCalledWith({
      where: { taskId: "task-1" },
    });
    expect(prisma.taskUser.deleteMany).toHaveBeenCalledWith({
      where: { taskId: "task-1" },
    });
    expect(prisma.task.delete).toHaveBeenCalledWith({
      where: { id: "task-1" },
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  test.each(["ADMIN", "USER"])(
    "DELETE /api/tasks/:id denies %s users",
    async (role) => {
      const response = await request(app)
        .delete("/api/tasks/task-1")
        .set("Authorization", `Bearer ${tokenFor(role)}`);

      expect(response.statusCode).toBe(403);
      expect(prisma.task.findUnique).not.toHaveBeenCalled();
    },
  );

  test("PATCH /api/tasks/:id/assign assigns a user", async () => {
    prisma.task.findUnique.mockResolvedValue({ id: "task-1", title: "Test task" });
    prisma.user.findUnique.mockResolvedValue({
      id: "user-2",
      email: "user@example.com",
      username: "user2",
    });
    prisma.taskUser.findUnique.mockResolvedValue(null);
    prisma.taskUser.create.mockResolvedValue({});

    const response = await request(app)
      .patch("/api/tasks/task-1/assign")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe("User assigned to task successfully.");
  });

  test("PATCH /api/tasks/:id/assign reports email failure after assignment succeeds", async () => {
    prisma.task.findUnique.mockResolvedValue({ id: "task-1", title: "Test task" });
    prisma.user.findUnique.mockResolvedValue({
      id: "user-2",
      email: "user@example.com",
      username: "user2",
    });
    prisma.taskUser.findUnique.mockResolvedValue(null);
    prisma.taskUser.create.mockResolvedValue({});
    sendEmail.mockRejectedValueOnce(new Error("SMTP unavailable"));

    const response = await request(app)
      .patch("/api/tasks/task-1/assign")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe("User assigned to task successfully.");
    expect(response.body.warnings).toContain(
      "User assigned, but the email notification could not be sent.",
    );
    expect(prisma.taskUser.create).toHaveBeenCalled();
  });

  test("DELETE /api/tasks/:id/remove removes an assigned user", async () => {
    prisma.task.findUnique.mockResolvedValue({ id: "task-1" });
    prisma.user.findUnique.mockResolvedValue({ id: "user-2" });
    prisma.taskUser.findUnique.mockResolvedValue({ taskId: "task-1", userId: "user-2" });
    prisma.taskUser.delete.mockResolvedValue({});

    const response = await request(app)
      .delete("/api/tasks/task-1/remove")
      .set("Authorization", `Bearer ${tokenFor("ADMIN")}`)
      .send({ userId: "user-2" });

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe("User removed from task successfully");
  });

  test("GET /api/tasks/:id/assignees returns assigned users", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "route-test-user",
    });
    prisma.taskUser.findMany.mockResolvedValue([
      { user: { id: "user-2", username: "user2", email: "user@example.com", role: "USER" } },
    ]);

    const response = await request(app)
      .get("/api/tasks/task-1/assignees")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveLength(1);
    expect(prisma.taskUser.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          user: {
            select: expect.objectContaining({ username: true }),
          },
        },
      }),
    );
  });

  test("GET /api/tasks/:id/comments returns task comments", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "route-test-user",
    });
    prisma.comment.findMany.mockResolvedValue([{ id: "comment-1", content: "Comment" }]);

    const response = await request(app)
      .get("/api/tasks/task-1/comments")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.data).toEqual([{ id: "comment-1", content: "Comment" }]);
  });

  test("GET /api/tasks/:id/summary summarizes task comments", async () => {
    prisma.task.findUnique.mockResolvedValue({
      id: "task-1",
      createdById: "route-test-user",
    });
    prisma.comment.findMany.mockResolvedValue([{ content: "Comment" }]);
    generateContent.mockResolvedValue("A short summary");

    const response = await request(app)
      .get("/api/tasks/task-1/summary")
      .set("Authorization", `Bearer ${tokenFor()}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toEqual({ success: true, data: "A short summary" });
  });
});
