const prisma = require("../../config/db");

const isAdministrator = (user) =>
  user.role === "ADMIN" || user.role === "SUPER_ADMIN";

const canAccessTask = async (task, user) => {
  if (isAdministrator(user) || task.createdById === user.id) return true;
  if (!task.projectId) return false;

  const [project, projectUser, taskUser] = await Promise.all([
    prisma.project.findUnique({
      where: { id: task.projectId },
      select: { createdById: true },
    }),
    prisma.projectUser.findUnique({
      where: {
        projectId_userId: { projectId: task.projectId, userId: user.id },
      },
    }),
    prisma.taskUser.findUnique({
      where: { taskId_userId: { taskId: task.id, userId: user.id } },
    }),
  ]);

  return (
    project?.createdById === user.id || Boolean(projectUser) || Boolean(taskUser)
  );
};

const canManageTask = async (task, user) => {
  if (isAdministrator(user) || task.createdById === user.id) {
    return true;
  }

  if (!task.projectId) {
    return false;
  }

  const project = await prisma.project.findUnique({
    where: { id: task.projectId },
    select: { createdById: true },
  });

  return project?.createdById === user.id;
};

module.exports = { canAccessTask, canManageTask, isAdministrator };
