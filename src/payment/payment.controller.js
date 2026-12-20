const {
  PaymentServiceError,
  createPaymentOrder,
  getPaymentHistory,
  verifyPayment,
} = require("./payment.service");

function respondWithError(res, error, fallback) {
  if (error instanceof PaymentServiceError) {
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
 * @swagger
 * /api/payments/create-order:
 *   post:
 *     summary: Create a Razorpay order for an active paid plan
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [planId]
 *             properties:
 *               planId:
 *                 type: string
 *     responses:
 *       201:
 *         description: Order and pending payment record created
 *       400:
 *         description: Invalid plan selection
 *       401:
 *         description: Authentication required
 *       404:
 *         description: Active plan not found
 *       503:
 *         description: Payment provider is not configured
 */
async function createOrder(req, res) {
  try {
    const data = await createPaymentOrder(req.user, req.body?.planId);
    return res.status(201).json({
      status: "success",
      message: "Payment order created.",
      data,
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to create payment order.");
  }
}

/**
 * @swagger
 * /api/payments/verify:
 *   post:
 *     summary: Verify a Razorpay payment and activate its subscription
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [razorpay_order_id, razorpay_payment_id, razorpay_signature]
 *             properties:
 *               razorpay_order_id:
 *                 type: string
 *               razorpay_payment_id:
 *                 type: string
 *               razorpay_signature:
 *                 type: string
 *     responses:
 *       200:
 *         description: Payment verified; response is idempotent for the same payment
 *       400:
 *         description: Invalid request or signature
 *       401:
 *         description: Authentication required
 *       402:
 *         description: Payment failed at Razorpay
 *       404:
 *         description: Payment order not found for this user
 *       409:
 *         description: Payment is not captured or has already been processed
 */
async function verify(req, res) {
  try {
    const result = await verifyPayment(req.user, {
      orderId: req.body?.razorpay_order_id,
      paymentId: req.body?.razorpay_payment_id,
      signature: req.body?.razorpay_signature,
    });
    return res.status(200).json({
      status: "success",
      message: result.alreadyProcessed
        ? "Payment was already verified."
        : "Payment verified and subscription activated.",
      data: result,
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to verify payment.");
  }
}

function parsePositiveInteger(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * @swagger
 * /api/payments/history:
 *   get:
 *     summary: Get the authenticated user's payment history
 *     tags: [Payments]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 100
 *     responses:
 *       200:
 *         description: Paginated payment history. Amount is in paise.
 *       400:
 *         description: Invalid pagination values
 *       401:
 *         description: Authentication required
 */
async function history(req, res) {
  const page = parsePositiveInteger(req.query.page, 1);
  const limit = parsePositiveInteger(req.query.limit, 20);
  if (page === null || limit === null || limit > 100) {
    return res.status(400).json({
      status: "failed",
      message: "page must be positive and limit must be between 1 and 100.",
    });
  }

  try {
    const result = await getPaymentHistory(req.user.id, page, limit);
    return res.status(200).json({
      status: "success",
      data: result.data,
      meta: result.meta,
    });
  } catch (error) {
    return respondWithError(res, error, "Unable to fetch payment history.");
  }
}

module.exports = { createOrder, history, verify };
