import { createServer, type Server } from "http";
import type { AddressInfo } from "net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/db";
import { mailProvider, sendMail } from "@/lib/integrations/mail";

/** Stands in for the send-mail function: reads the stored message by id, as the real one does. */
let server: Server; let answer = { status: 200, body: {} as object }; let seen: { body: unknown; row: unknown }[] = [];
const message = { to: "relay-test@example.com", subject: "Relay test", text: "Hello" };
const left = () => prisma.mailOutbox.count({ where: { to: message.to } });

beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = ""; req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const body = JSON.parse(raw);
      seen.push({ body, row: await prisma.mailOutbox.findUnique({ where: { id: body.id } }) });
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  vi.stubEnv("BREVO_API_KEY", ""); vi.stubEnv("MAIL_RELAY_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
});
beforeEach(() => { seen = []; });
afterAll(async () => { vi.unstubAllEnvs(); server.close(); await prisma.$disconnect(); });

describe("Gmail relay", () => {
  it("stores the message, sends only its id, and leaves nothing behind", async () => {
    answer = { status: 200, body: { messageId: "<1@gmail>" } };
    expect(mailProvider()).toBe("gmail");
    await expect(sendMail(message)).resolves.toMatchObject({ messageId: "<1@gmail>" });
    expect(seen).toHaveLength(1);
    expect(Object.keys(seen[0].body as object)).toEqual(["id"]);
    expect(seen[0].row).toMatchObject(message);
    expect(await left()).toBe(0);
  });
  it("reports why a send failed and still removes the message", async () => {
    answer = { status: 502, body: { error: "Invalid login" } };
    await expect(sendMail(message)).rejects.toThrow("Gmail sending failed (502): Invalid login");
    expect(await left()).toBe(0);
  });
});
