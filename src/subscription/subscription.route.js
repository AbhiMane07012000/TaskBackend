const express = require("express");
const router = express.Router();

const {
  createOrder,
  me,
  status,
} = require("./subscription.controller");
const { protect } = require("../auth/auth.middleware");

router.get("/me", protect, me);
router.get("/status", protect, status);
router.post("/create-order", protect, createOrder);

module.exports = router;