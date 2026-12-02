// @ts-nocheck
module.exports = {
  apps: [{
    name: 'whatsapp-resolver',
    script: 'index.js',
    env: {
      PORT: 3200,
      // From the host env. No literal: a published value is refused in production.
      SERVICE_SECRET: process.env.WA_SECRET || process.env.SERVICE_SECRET,
    }
  }]
};
