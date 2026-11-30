// Runs once, when the MongoDB volume is first created: the portal's own database user.
db = db.getSiblingDB('aph_portal');
db.createUser({ user: 'aphportal', pwd: process.env.MONGO_APP_PASSWORD, roles: [{ role: 'readWrite', db: 'aph_portal' }] });
