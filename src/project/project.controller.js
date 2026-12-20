const prisma = require("../../config/db");

const { createNotification } = require("../notification/notification.service");
const { generateContent } = require("../../config/ai");

const { sendEmail } = require("../../utils/mailer");
const {
  SubscriptionServiceError,
  getPlanForUser,
  runSerializable,
} = require("../subscription/subscription.service");
const { PlanLimitError, assertPlanLimit } = require("../subscription/plan-limits");

const hasAdminAccess = (role) => role === "ADMIN" || role === "SUPER_ADMIN";

/**
 * @swagger
 * tags:
 *   name: Projects
 *   description: Project management
 *
 * components:
 *   schemas:
 *     Project:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         name:
 *           type: string
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *         createdById:
 *           type: integer
 *     CreateProjectInput:
 *       type: object
 *       required:
 *         - name
 *       properties:
 *         name:
 *           type: string
 *     UpdateProjectInput:
 *       type: object
 *       properties:
 *         name:
 *           type: string
 */

/**
 * @swagger
 * /api/projects:
 *   post:
 *     tags:
 *       - Projects
 *     summary: Create a new project
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateProjectInput'
 *     responses:
 *       201:
 *         description: Project created successfully
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Project'
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Project quota reached for the creator's current plan
 */
const createProject = async (req, res) => {
  try {
    const { name, description } = req.body;

    if (!name) {
      return res.status(400).json({ message: "Name is required." });
    }

    const plan = await getPlanForUser(req.user.id);
    const project = await runSerializable(async (tx) => {
      const currentCount = await tx.project.count({
        where: { createdById: req.user.id },
      });
      assertPlanLimit(plan.maxProjects, currentCount, "projects");

      return tx.project.create({
        data: {
          name,
          description,
          createdBy: { connect: { id: req.user.id } },
        },
      });
    });

    return res.status(201).json(project);
  } catch (error) {
    if (
      error instanceof PlanLimitError ||
      error instanceof SubscriptionServiceError
    ) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return res
      .status(500)
      .json({ message: "Unable to create project." });
  }
};

/**
 * @swagger
 * /api/projects:
 *   get:
 *     tags:
 *       - Projects
 *     summary: Get all projects
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: List of projects
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 $ref: '#/components/schemas/Project'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: No projects found
 *       500:
 *         description: Failed to fetch projects
 */
const getProjects = async (req, res) => {
  try {
    const where = hasAdminAccess(req.user.role)
      ? {}
      : {
          OR: [
            { createdById: req.user.id },
            { users: { some: { userId: req.user.id } } },
          ],
        };
    const projects = await prisma.project.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });

    return res.status(200).json(projects);
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Unable to fetch projects.", error: error.message });
  }
};

/**
 * @swagger
 * /api/projects/{id}:
 *   get:
 *     tags:
 *       - Projects
 *     summary: Get a project by ID
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     responses:
 *       200:
 *         description: Project details
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Project'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: Project not found
 */
const getProjectById = async (req, res) => {
  try {
    const { id } = req.params;

    const project = await prisma.project.findUnique({
      where: { id },
    });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    if (!hasAdminAccess(req.user.role) && project.createdById !== req.user.id) {
      const membership = await prisma.projectUser.findUnique({
        where: {
          projectId_userId: { projectId: id, userId: req.user.id },
        },
      });

      if (!membership) {
        return res.status(403).json({ message: "Access denied." });
      }
    }

    return res.status(200).json(project);
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Unable to fetch project.", error: error.message });
  }
};

/**
 * @swagger
 * /api/projects/{id}:
 *   put:
 *     tags:
 *       - Projects
 *     summary: Update a project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/UpdateProjectInput'
 *     responses:
 *       200:
 *         description: Updated project
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Project'
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: Project not found
 */
const updateProject = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const project = await prisma.project.findUnique({ where: { id } });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    if (!hasAdminAccess(req.user.role) && project.createdById !== req.user.id) {
      return res.status(403).json({ message: "Access denied." });
    }

    const updatedFields = {};

    if (name !== undefined) updatedFields.name = name;
    if (description !== undefined) updatedFields.description = description;
    if (Object.keys(updatedFields).length === 0) {
      return res.status(400).json({ message: "No update fields provided." });
    }

    const updatedProject = await prisma.project.update({
      where: { id },
      data: updatedFields,
    });

    return res.status(200).json(updatedProject);
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Unable to update project.", error: error.message });
  }
};

/**
 * @swagger
 * /api/projects/{id}:
 *   delete:
 *     tags:
 *       - Projects
 *     summary: Delete a project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     responses:
 *       204:
 *         description: Project deleted successfully
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: Project not found
 */
const deleteProject = async (req, res) => {
  try {
    const { id } = req.params;

    const project = await prisma.project.findUnique({ where: { id } });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    await prisma.project.delete({ where: { id } });

    return res.status(204).send();
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Unable to delete project.", error: error.message });
  }
};

/**
 *
 * @swagger
 *
 * /api/projects/{id}/users:
 *   post:
 *     tags:
 *       - Projects
 *     summary: Add a user to a project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - userId
 *             properties:
 *               userId:
 *                 type: string
 *     responses:
 *       200:
 *         description: User added to project successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 warnings:
 *                   type: array
 *                   items:
 *                     type: string
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied or the project member quota is reached
 *       404:
 *         description: Project not found
 */

const addUserToProject = async (req, res) => {
  try {
    const { id: projectId } = req.params;
    const userId =
      typeof req.body?.userId === "string" ? req.body.userId.trim() : "";

    if (!userId) {
      return res.status(400).json({ message: "userId is required." });
    }

    // Check if project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    if (!hasAdminAccess(req.user.role)) {
      return res.status(403).json({ message: "Access denied." });
    }

    // Check if user exists
    const user = await prisma.user.findUnique({ where: { id: userId } });

   
    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    // Check if user is already in the project
    const existingProjectUser = await prisma.projectUser.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });

    if (existingProjectUser) {
      return res
        .status(400)
        .json({ message: "User is already working in this project." });
    }

    if (userId === project.createdById) {
      return res
        .status(400)
        .json({ message: "The project creator is already a member." });
    }

    const plan = await getPlanForUser(project.createdById);
    await runSerializable(async (tx) => {
      const currentMembers = await tx.projectUser.count({
        where: {
          projectId,
          userId: { not: project.createdById },
        },
      });
      assertPlanLimit(
        plan.maxMembers,
        currentMembers + 1,
        "members per project",
      );

      await tx.projectUser.create({
        data: {
          project: { connect: { id: projectId } },
          user: { connect: { id: userId } },
        },
      });
    });

    const warnings = [];

    try {
      await createNotification(
        userId,
        "PROJECT_UPDATED",
        `You have been added to project: ${project.name}`,
      );
    } catch (error) {
      console.error("Failed to create project assignment notification.", error);
      warnings.push("The in-app notification could not be created.");
    }

    try {
      await sendEmail({
        to: user.email,
        subject: `You have been assigned to ${project.name}`,
        text: `You have been assigned to the project: ${project.name}`,
        html: `<p>Hi ${user.username}, you have been assigned to the project: ${project.name}</p>`,
      });
    } catch (error) {
      console.error("Failed to send project assignment email.", error);
      warnings.push("The assignment email could not be sent.");
    }

    return res.status(200).json({
      message: "User added to project successfully.",
      warnings,
    });
  } catch (error) {
    if (
      error instanceof PlanLimitError ||
      error instanceof SubscriptionServiceError
    ) {
      return res.status(error.statusCode).json({ message: error.message });
    }
    return res.status(500).json({
      message: "Unable to add user to project.",
    });
  }
};

/**
 * @swagger
 * /api/projects/{projectId}/users:
 *   get:
 *     tags:
 *       - Projects
 *     summary: Get all users working in a project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     responses:
 *       200:
 *         description: List of users working in the project
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   id:
 *                     type: string
 *                   name:
 *                     type: string
 *                   email:
 *                     type: string
 *                   role:
 *                     type: string
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: Project not found
 */
const getProjectsUser = async (req, res) => {
  try {
    const { id: projectId } = req.params;

    // Check if project exists
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    if (!hasAdminAccess(req.user.role) && project.createdById !== req.user.id) {
      return res.status(403).json({ message: "Access denied." });
    }

    // Get all users working in the project
    const projectUsers = await prisma.projectUser.findMany({
      where: { projectId },
      include: {
        user: {
          select: {
            id: true,
            username: true,
            email: true,
            role: true,
          },
        },
      },
    });

    const users = projectUsers.map((pu) => pu.user);

    return res.status(200).json(users);
  } catch (error) {
    return res.status(500).json({
      message: "Unable to fetch project users.",
      error: error.message,
    });
  }
};

/**
 * @swagger
 *
 * /api/projects/{id}/users:
 *   delete:
 *     tags:
 *       - Projects
 *     summary: Remove a user from a project
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema:
 *           type: string
 *         description: Project ID
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - userId
 *             properties:
 *               userId:
 *                 type: string
 *     responses:
 *       200:
 *         description: User removed from project successfully
 *       400:
 *         description: Validation error
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: Access denied
 *       404:
 *         description: Project or user not found
 */
const removeUserFromProject = async (req, res) => {
  const { id: projectId } = req.params;
  const userId =
    typeof req.body?.userId === "string" ? req.body.userId.trim() : "";

  if (!userId) {
    return res.status(400).json({ message: "userId is required." });
  }

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      return res.status(404).json({ message: "User not found." });
    }

    const ProjectUser = await prisma.projectUser.findUnique({
      where: { projectId_userId: { projectId, userId } },
    });

    if (!ProjectUser) {
      return res
        .status(404)
        .json({ message: "User is not part of the project." });
    }

    await prisma.projectUser.delete({
      where: { projectId_userId: { projectId, userId } },
    });

    return res
      .status(200)
      .json({ message: "User removed from project successfully." });
  } catch (error) {
    return res.status(500).json({
      message: "Unable to remove user from project.",
      error: error.message,
    });
  }
};

const getProjectTasksSuggestion = async (req, res) => {
  try {
    const { id: projectId } = req.params;

    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      return res.status(404).json({ message: "Project not found." });
    }

    const TaskSuggestions = await generateContent(
      `Suggest practical tasks for a project with the following description: ${project.description || "No description provided"}. Return the response as well-structured Markdown with a brief introduction, descriptive headings, and nested task bullet lists. Do not wrap the response in a code fence.`,
    );

    if (!TaskSuggestions) {
      return res.status(404).json({ message: "No task suggestions found." });
    }

    return res.status(200).json({ status: "success", data: TaskSuggestions });
  } catch (error) {
    return res.status(500).json({
      message: "Unable to fetch project tasks suggestion.",
      error: error.message,
    });
  }
};

module.exports = {
  createProject,
  getProjects,
  getProjectById,
  updateProject,
  deleteProject,
  addUserToProject,
  getProjectsUser,
  removeUserFromProject,
  getProjectTasksSuggestion,
};
