const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { Storage } = require('../utils/storage');

const JWT_SECRET = process.env.JWT_SECRET;
const usersStorage = new Storage('users.json');

/**
 * Describe what is wrong with the configured JWT secret, or null if it is usable.
 * All example values shipped with this project start with "change-this".
 */
function getJwtSecretProblem(secret = JWT_SECRET) {
  if (!secret || !secret.trim()) return 'JWT_SECRET ist nicht gesetzt.';
  if (secret.trim().startsWith('change-this')) return 'JWT_SECRET enthält noch den Beispielwert.';
  return null;
}

/**
 * Generate JWT token
 */
function generateToken(username) {
  return jwt.sign({ username }, JWT_SECRET, { expiresIn: '24h' });
}

/**
 * Verify JWT token
 */
function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch (error) {
    return null;
  }
}

/**
 * Hash password
 */
async function hashPassword(password) {
  return bcrypt.hash(password, 10);
}

/**
 * Compare password
 */
async function comparePassword(password, hash) {
  return bcrypt.compare(password, hash);
}

/**
 * Authenticate user
 */
async function authenticateUser(username, password) {
  const users = await usersStorage.read();
  
  if (!users || !users.admin?.passwordHash || users.admin.username !== username) {
    return null;
  }

  const isValid = await comparePassword(password, users.admin.passwordHash);
  
  if (!isValid) {
    return null;
  }

  return { username: users.admin.username };
}

/**
 * True as long as no admin password has been set
 */
async function isSetupRequired() {
  const users = await usersStorage.read();
  return !users?.admin?.passwordHash;
}

/**
 * Set admin password
 * @param {Object} options
 * @param {boolean} options.onlyIfUnset - Fail with code ALREADY_SET if a password exists
 */
async function setAdminPassword(newPassword, { onlyIfUnset = false } = {}) {
  const passwordHash = await hashPassword(newPassword);
  
  await usersStorage.update(users => {
    // Checked inside the update, so that two parallel setups cannot both succeed
    if (onlyIfUnset && users.admin?.passwordHash) {
      throw Object.assign(new Error('Admin-Passwort ist bereits gesetzt'), { code: 'ALREADY_SET' });
    }
    if (!users.admin) {
      users.admin = { username: 'admin' };
    }
    users.admin.passwordHash = passwordHash;
    users.admin.updatedAt = new Date().toISOString();
    return users;
  });
}

module.exports = {
  getJwtSecretProblem,
  isSetupRequired,
  generateToken,
  verifyToken,
  hashPassword,
  comparePassword,
  authenticateUser,
  setAdminPassword
};
