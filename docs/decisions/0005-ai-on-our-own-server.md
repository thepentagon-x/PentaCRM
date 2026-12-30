# 5. The AI runs on our own server and can only propose

The assistant uses the Messages API of Anthropic from our server, not a hosted agent. A hosted agent would mean less code, but
it keeps chats with customer data at Anthropic until someone deletes them. Here a chat is encrypted in Redis and gone after an hour.

Text from customers can contain instructions, and no prompt stops that with certainty. So safety does not depend on the prompt:
tools read as the signed-in person, and a change is only a sealed proposal that a person confirms. Sending is not a tool at all.

One model, Claude Haiku 5.5, does everything. It is fast and cheap, and may answer hard questions less well than a larger one.
The model is one constant in `claude.ts`; the prices in `packages/domain/src/ai-cost.ts` have to change with it.
