const express = require('express');
const router = express.Router();

const {
  protect,
  superAdminOnly,
  AdminOrSuperAdmin,
} = require('../auth/auth.middleware');
// const { createProjectRateLimiter } = require('../../middlewares/projectRateLimit.middleware');
const {createProject,getProjects,getProjectById,updateProject,deleteProject, getProjectsUser,addUserToProject, removeUserFromProject, getProjectTasksSuggestion } = require('./project.controller');

router.post('/', protect, superAdminOnly, createProject);

router.get('/', protect, getProjects);

router.get('/:id', protect, getProjectById);

router.patch('/:id', protect, updateProject);

router.delete('/:id', protect, superAdminOnly , deleteProject);

router.get('/:id/users', protect, getProjectsUser);

router.post('/:id/users', protect, AdminOrSuperAdmin, addUserToProject);

router.delete('/:id/users', protect, AdminOrSuperAdmin, removeUserFromProject);

router.get(
  '/:id/tasks/suggestions',
  protect,
  AdminOrSuperAdmin,
  getProjectTasksSuggestion,
);

module.exports = router;