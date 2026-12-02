
import { describe as describeEmbed, expect as expectEmbed, it as itEmbed } from 'vitest';
import { ConfiguredProvider as WrappedProvider } from './configured-provider';
import { hasEmbeddings } from './embeddings';
import { MockProvider } from './mock-provider';

describeEmbed('ConfiguredProvider embeddings forwarding', () => {
  itEmbed('exposes embeddings when the inner provider can embed, mapping the alias', async () => {
    const inner = new MockProvider();
    const provider = new WrappedProvider(inner, new Map([['alias/embed', 'embed-model']]), 'mock');
    expectEmbed(hasEmbeddings(provider)).toBe(true);

    const result = await provider.embeddings!(
      { model: 'alias/embed', input: ['hello'] },
      new AbortController().signal,
    );
    expectEmbed(result.model).toBe('embed-model');
    expectEmbed(result.embeddings).toHaveLength(1);
  });

  itEmbed('does not advertise embeddings when the inner provider lacks the port', () => {
    const noEmbeddings = { ...new MockProvider() } as unknown as MockProvider;
    // Strip the optional capability to simulate a chat-only provider.
    (noEmbeddings as unknown as { embeddings?: unknown }).embeddings = undefined;
    const provider = new WrappedProvider(noEmbeddings as never, new Map([['alias/chat', 'chat-model']]), 'chat');
    expectEmbed(hasEmbeddings(provider)).toBe(false);
  });
});
