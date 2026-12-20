const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const dotenv = require("dotenv");
const swaggerUi = require("swagger-ui-express");
const swaggerUiDist = require("swagger-ui-dist");
const morgan = require('morgan');
const path = require("path");


const swaggerSpec = require("../config/swagger");

dotenv.config();


const app = express();

const allowedOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3011",
  "https://task-management-frontend-build.vercel.app",
  "https://taskflow-pro-management.vercel.app/"
];

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error(`CORS blocked for origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(cookieParser());
app.use(morgan('dev'));
app.use(express.json());

const authRoutes = require("./auth/auth.routes");
const taskRoutes = require("./task/task.routes");
const projectRoutes = require("./project/project.route");
const userRoutes = require("./user/user.route");
const dashboardRoutes = require("./dashboard/dashboard.route");
const commentRoutes = require("./comment/comment.route");
const notificationRoutes = require("./notification/notification.route");
const planRoutes = require("./plan/plan.route");
const subscriptionRoutes = require("./subscription/subscription.route");
const paymentRoutes = require("./payment/payment.route");

app.use("/api/auth", authRoutes);
app.use("/api/tasks", taskRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/users", userRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/comments", commentRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/plans", planRoutes);
app.use("/api/subscriptions", subscriptionRoutes);
app.use("/api/payments", paymentRoutes);


// app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// // Swagger JSON
// app.get("/api-docs.json", (req, res) => {
//   res.json(swaggerSpec); 
// });


// Swagger JSON
app.get("/api-docs.json", (req, res) => {
  res.json(swaggerSpec);
});

// Swagger UI
app.use(
  "/api-docs",
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, {
    explorer: true,
    customSiteTitle: "TaskBackend API",
    swaggerOptions: {
      persistAuthorization: true,
    },
  })
);



module.exports = app;