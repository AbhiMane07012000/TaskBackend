const express = require("express");
const { protect } = require("../auth/auth.middleware");
const {
  createOrder,
  history,
  verify,
} = require("./payment.controller");

const router = express.Router();

router.post("/create-order", protect, createOrder);
router.post("/verify", protect, verify);
router.get("/history", protect, history);

module.exports = router;
