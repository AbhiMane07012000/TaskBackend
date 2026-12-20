const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const prisma = require("../../config/db");
const {
  generateAccessToken,
  generateRefreshToken,
} = require("../../utils/token");
const e = require("express");

const { sendEmail } = require("../../utils/mailer");

/**
 * @swagger
 * tags:
 *   name: Auth
 *   description: Authentication routes
 * components:
 *   schemas:
 *     User:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         email:
 *           type: string
 *         name:
 *           type: string
 *         role:
 *           type: string
 *           enum: [USER, ADMIN]
 *         createdAt:
 *           type: string
 *           format: date-time
 *         updatedAt:
 *           type: string
 *           format: date-time
 *
 *
 */

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               username:
 *                 type: string
 *                 example: John Doe
 *               email:
 *                 type: string
 *                 example: user@example.com
 *               password:
 *                 type: string
 *                 example: password123
 *               role:
 *                 type: enum
 *                 enum: [USER, ADMIN]
 *                 example: USER
 *                 default: USER
 *     responses:
 *       201:
 *         description: User created
 *       400:
 *         description: Email and password are required
 *       409:
 *         description: Email already in use
 *       500:
 *         description: Registration failed
 */
const register = async (req, res) => {
  const { email, password, username, role } = req.body;

  if (!email) {
    return res.status(400).json({ message: "Email is required" });
  }

  if(!password){
    return res.status(400).json({ message:"Password is required" })
  }

  const allowedRoles = ["ADMIN", "USER"];
  const assignedRole = allowedRoles.includes(role) ? role : null;

  if(assignedRole === null){
    return res.status(400).json({message:"Invalid Role."})
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { email: true },
  });
  if (existingUser) {
    return res.status(409).json({ message: "Email already in use" });
  }
  try {
    const hashed = await bcrypt.hash(password, 10);
    const goPlan = await prisma.plan.findUnique({
      where: { name: "GO" },
    });

    if (!goPlan || !goPlan.isActive) {
      return res.status(503).json({ message: "The GO plan is not available." });
    }

    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: { email, password: hashed, username, role: assignedRole },
      });

      await tx.subscription.create({
        data: {
          userID: createdUser.id,
          planId: goPlan.id,
          status: "ACTIVE",
        },
      });

      return createdUser;
    });

    res.status(201).json({
      message: "User created",
      data: {
        UserId: user.id,
      },
    });

    await sendEmail({
      to: user.email,
      subject: "Welcome to TaskFlow!",
      text: `Hi ${user.username}, welcome to TaskFlow!`,
      html: `<p>Hi ${user.username}, welcome to TaskFlow!</p><br/>We are excited to have you on board. Start managing your tasks efficiently today! <br/> <br/> Best regards,<br>The TaskFlow Team</p>   `,
    });
    
  } catch (error) {
    console.error("Registration error:", error);
    res.status(500).json({ message: "Registration failed" });
  }
};

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Login and get tokens
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 example: user@example.com
 *               password:
 *                 type: string
 *                 example: password123
 *     responses:
 *       200:
 *         description: Returns accessToken and refreshToken
 *       400:
 *         description: Email and password are required
 *       401:
 *         description: Invalid credentials
 *       500:
 *         description: Login failed
 */
const login = async (req, res) => {
  const { email, password } = req.body;

  if (!email ) {
    return res.status(400).json({ message: "Email is required" });
  }

  if(!password){
    return res.status(400).json({message:"Password is required"})
  }

  try {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !(await bcrypt.compare(password, user.password))) {
      return res.status(401).json({ message: "Invalid credentials" });
    }

    const accessToken = generateAccessToken(user);
    const refreshToken = generateRefreshToken(user);

    // 🍪 store refresh token in cookie
    res.cookie("jid", refreshToken, {
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      path: "/api/auth/refresh",
    });

    res.json({ accessToken });
  } catch (error) {
    console.error("Login error:", error);
    res.status(500).json({ message: "Login failed" });
  }
};

/**
 * @swagger
 * /api/auth/me:
 *   get:
 *     summary: Get current logged in user
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Returns user info
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: User not found
 *       500:
 *         description: Failed to fetch user
 */
const me = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    res.json({
      user: {
        id: user.id,
        email: user.email,
        createdAt: user.createdAt,
        username: user.username,
        role: user.role,
        updatedAt: user.updatedAt,
      },
    });
  } catch (error) {
    console.error("Fetch user error:", error);
    res.status(500).json({ message: "Failed to fetch user" });
  }
};

/**
 * @swagger
 * /api/auth/refresh:
 *   post:
 *     summary: Get a new access token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Returns new accessToken and refreshToken
 *       401:
 *         description: No refresh token provided
 *       403:
 *         description: Invalid or expired refresh token
 *       500:
 *         description: Failed to refresh token
 */
const refresh = async (req, res) => {
  const token = req.cookies.jid;

  if (!token) {
    return res.status(401).json({ message: "No refresh token provided" });
  }

  let payload;

  try {
    payload = jwt.verify(token, process.env.JWT_REFRESH_SECRET);
  } catch {
    return res
      .status(403)
      .json({ message: "Invalid or expired refresh token" });
  }

  const user = await prisma.user.findUnique({
    where: { id: payload.id },
  });

  if (!user || user.tokenVersion !== payload.tokenVersion) {
    return res
      .status(403)
      .json({ message: "Invalid or expired refresh token" });
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      tokenVersion: { increment: 1 },
    },
  });

  const updatedUser = await prisma.user.findUnique({
    where: { id: user.id },
  });

  const newRefreshToken = generateRefreshToken(updatedUser);

  res.cookie("jid", newRefreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: "strict",
    path: "/api/auth/refresh",
  });

  const accessToken = generateAccessToken(updatedUser);

  return res.json({ accessToken });
};

/**
 * @swagger
 * /api/auth/logout:
 *   post:
 *     summary: Logout and invalidate refresh token
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Logged out successfully
 *       400:
 *         description: No refresh token provided
 *       500:
 *         description: Logout failed
 */
const logout = async (req, res) => {
  const userId = req.user.id;

  await prisma.user.update({
    where: { id: userId },
    data: {
      tokenVersion: { increment: 1 },
    },
  });

  res.clearCookie("jid", { path: "/api/auth/refresh" });

  res.json({ message: "Logged out" });
};

/**
 * @swagger
 * /api/auth/change-password:
 *   put:
 *     summary: Change user password
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [oldPassword, newPassword]
 *             properties:
 *               oldPassword:
 *                 type: string
 *                 example: oldpassword123
 *               newPassword:
 *                 type: string
 *                 example: newpassword456
 *     responses:
 *       200:
 *         description: Password changed successfully
 *       400:
 *         description: Old and new password are required or new password is same as old password
 *       401:
 *         description: Old password is incorrect
 *       403:
 *         description: You are not authorized to change this user's password
 *       404:
 *         description: User not found
 *       500:
 *         description: Failed to change password
 */
const changePassword = async (req, res) => {
  const userId = req.user.id;
  const { oldPassword, newPassword } = req.body;

  if (!oldPassword) {
    return res
      .status(400)
      .json({ message: "Oldpassword are required" });
  }

  if (!newPassword) {
    return res
      .status(400)
      .json({ message: "New password are required" });
  }

  if (oldPassword === newPassword) {
    return res
      .status(400)
      .json({ message: "New password cannot be the same as old password" });
  }

  try {
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const isMatch = await bcrypt.compare(oldPassword, user.password);

    if (!isMatch) {
      return res.status(401).json({ message: "Old password is incorrect" });
    }

    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({
      where: { id: userId },
      data: { password: hashed },
    });

    return res.status(200).json({ message: "Password changed successfully" });
  } catch (error) {
    return res
      .status(500)
      .json({ message: "Failed to change password", error: error.message });
  }
};

module.exports = { register, login, me, refresh, logout, changePassword };
