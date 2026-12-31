const env = process.env;
export const config = {
  port: Number(env.PORT ?? 3200),
  /** Public address, used in links we send out. Never taken from a request header. */
  baseUrl: (env.BASE_URL || `http://localhost:${env.PORT ?? 3200}`).replace(/\/$/, ''),
  db: env.DB_PATH || new URL('../data/thrice.db', import.meta.url).pathname,
  trustProxy: env.TRUST_PROXY === '1',
  /** Only the first account can sign up by itself; everyone else needs an invite. */
  closed: env.CLOSED === '1',
  mail: { key: env.MAIL_KEY ?? '', from: env.MAIL_FROM ?? '', url: env.MAIL_URL || 'https://api.resend.com/emails' },
};
