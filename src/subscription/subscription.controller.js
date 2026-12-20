const {
  PaymentServiceError,
  createPaymentOrder,
} = require("../payment/payment.service");
const {
  SubscriptionServiceError,
  getCurrentSubscription,
} = require("./subscription.service");

function respondWithError(res, error, fallback) {
  if (
    error instanceof PaymentServiceError ||
    error instanceof SubscriptionServiceError
  ) {
    return res.status(error.statusCode).json({
      status: "failed",
      message: error.message,
    });
  }

  console.error(fallback, {
    code: error?.code,
    name: error?.name,
  });
  return res.status(500).json({
    status: "failed",
    message: fallback,
  });
}

/**
 * Legacy order endpoint. Keep its response shape while routing through the
 * persisted, server-priced payment flow.
 */
async function createOrder(req, res) {
  try {
    const order = await createPaymentOrder(req.user, req.body?.planId);
    return res.status(201).json({
      status: "success",
      message: "Order created successfully",
      data: {
        orderId: order.orderId,
        amount: order.amount,
        currency: order.currency,
        plan: order.plan,
      },
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to create payment order.");
  }
}

/**
 * @swagger
 * /api/subscriptions/me:
 *   get:
 *     summary: Get the authenticated user's current subscription
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current plan, status, dates, and plan limits
 *       401:
 *         description: Authentication required
 */
async function me(req, res) {
  try {
    const subscription = await getCurrentSubscription(req.user.id);
    return res.status(200).json({
      status: "success",
      data: subscription,
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to fetch subscription.");
  }
}

/**
 * @swagger
 * /api/subscriptions/status:
 *   get:
 *     summary: Get a concise status for the authenticated user's subscription
 *     tags: [Subscriptions]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Current subscription status and plan limits
 *       401:
 *         description: Authentication required
 */
async function status(req, res) {
  try {
    const subscription = await getCurrentSubscription(req.user.id);
    return res.status(200).json({
      status: "success",
      data: {
        isActive: subscription.status === "ACTIVE",
        plan: subscription.plan.name,
        subscription,
      },
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to fetch subscription status.");
  }
}

module.exports = {
  createOrder,
  me,
  status,
};
