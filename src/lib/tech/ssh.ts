import crypto from "crypto";
import { Client, type ConnectConfig } from "ssh2";
import { prisma } from "../db";
import { decryptSecret } from "../crypto";

export type TechConn = { id: string; host: string; port: number; username: string; authType: string; secretEnc: string | null; hostKeySha256: string | null };

export class HostKeyMismatch extends Error {}

/**
 * Opens an SSH connection with host-key pinning: the first successful connection stores the
 * server's key fingerprint; later connections refuse a different key (possible MITM).
 */
export function connectSsh(c: TechConn, timeoutMs = 15_000): Promise<{ client: Client; fingerprint: string; firstUse: boolean }> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let fingerprint = "";
    let mismatch = false;
    const secret = c.secretEnc ? decryptSecret(c.secretEnc) : undefined;
    const cfg: ConnectConfig = {
      host: c.host, port: c.port, username: c.username, readyTimeout: timeoutMs, keepaliveInterval: 20_000,
      ...(c.authType === "KEY" ? { privateKey: secret } : { password: secret }),
      hostVerifier: (key: Buffer) => {
        fingerprint = crypto.createHash("sha256").update(key).digest("base64");
        if (c.hostKeySha256 && c.hostKeySha256 !== fingerprint) { mismatch = true; return false; }
        return true;
      },
    };
    client.once("ready", async () => {
      try {
        const firstUse = !c.hostKeySha256;
        // Pins only if nobody pinned another key or moved the connection while this one was being opened
        if (firstUse && !(await prisma.techConnection.updateMany({ where: { id: c.id, host: c.host, port: c.port, OR: [{ hostKeySha256: null }, { hostKeySha256: fingerprint }] }, data: { hostKeySha256: fingerprint } })).count) throw new HostKeyMismatch("The connection was changed while it was being opened. Try again.");
        resolve({ client, fingerprint, firstUse });
      } catch (e) { client.end(); reject(e); }
    });
    // Stays attached: a server can cause more errors after the first one, and an error nobody listens to ends the process
    client.on("error", (e) => reject(mismatch ? new HostKeyMismatch(`Host key changed (now SHA256:${fingerprint}). If the server was rebuilt, an administrator must reset the pinned key.`) : e));
    client.connect(cfg);
  });
}
