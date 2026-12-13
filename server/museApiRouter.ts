import express from 'express';

export interface MuseApiRouterOptions {
  createEmailUnsubscribeUrl?: (contactId: string) => string;
  onManualEmailSent?: (params: {
    ownerId?: string | null;
    contactId: string;
    recipientAddress: string;
    sourceType?: string | null;
    sentAtIso?: string | null;
  }) => Promise<void> | void;
  onContractSigned?: (params: {
    ownerId?: string | null;
    contactId: string;
  }) => Promise<void> | void;
}

export function createMuseApiRouter(_options: MuseApiRouterOptions = {}): express.Router {
  const router = express.Router();

  router.get('/api/muse/status', (_req, res) => {
    const tokenConfigured = Boolean(process.env.MUSE_API_TOKEN || process.env.MUSE_WEBHOOK_SECRET);
    res.json({
      success: true,
      enabled: tokenConfigured,
      mode: tokenConfigured ? 'configured' : 'standby',
    });
  });

  return router;
}
