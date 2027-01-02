import type { SessionUpdate } from "@agentclientprotocol/sdk";
import { type AgentContext, methods } from "@agentclientprotocol/sdk";

export class AcpClient {
  constructor(private readonly ctx: AgentContext) {}

  async update(sessionId: string, update: SessionUpdate): Promise<void> {
    await this.ctx.notify(methods.client.session.update, {
      sessionId,
      update,
    });
  }

  async requestPermission(
    params: Parameters<AgentContext["request"]>[1],
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.ctx.request(
      methods.client.session.requestPermission,
      params,
      signal ? { cancellationSignal: signal } : undefined,
    );
  }

  async createElicitation(
    params: Parameters<AgentContext["request"]>[1],
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.ctx.request(
      methods.client.elicitation.create,
      params,
      signal ? { cancellationSignal: signal } : undefined,
    );
  }
}
