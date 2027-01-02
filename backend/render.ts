import { generateHTML } from '@tiptap/html/server';
import type { TiptapNode } from '../shared/types.ts';
import { tiptapExtensions } from '../shared/tiptap.ts';

/** Convert the content of a slide to HTML. Unknown elements must not break the whole webinar. */
export function renderContent(content: TiptapNode): string {
  try {
    return generateHTML(content, tiptapExtensions);
  } catch (error) {
    console.error('Slide content could not be rendered:', error);
    return '<p>Diese Folie kann nicht angezeigt werden.</p>';
  }
}
