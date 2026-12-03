/**
 * WhatsApp service entry (Baileys multi-tenant).
 * Logic lives in @cybercontrol/wa-service + @cybercontrol/wa-auth — edit packages/, not here.
 */
import { createApp, installProcessHandlers } from '@cybercontrol/wa-service';

const { start, stop } = createApp();
// Before start(): a frame that fails to decrypt must not end every session (lifecycle.ts).
installProcessHandlers({ stop });
await start();
