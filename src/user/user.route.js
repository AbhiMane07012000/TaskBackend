const express = require('express');
const router = express. Router();
const {
  protect,
  superAdminOnly,
  AdminOrSuperAdmin,
} = require('../auth/auth.middleware');
const {getUsers, updateUser, changeUserPassword} = require('./user.controller');


router.get('/', protect, AdminOrSuperAdmin, getUsers);
router.patch('/:id', protect, superAdminOnly, updateUser);
router.put('/:id/password', protect, superAdminOnly, changeUserPassword);


module.exports = router;