import { Node, type Extensions } from '@tiptap/core';
import { Color } from '@tiptap/extension-color';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { Table } from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyle } from '@tiptap/extension-text-style';
import Underline from '@tiptap/extension-underline';
import StarterKit from '@tiptap/starter-kit';

const ImageWithClass = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      class: {
        default: 'img-medium',
        parseHTML: element => element.getAttribute('class') || 'img-medium',
        renderHTML: attributes => (attributes.class ? { class: attributes.class } : {})
      }
    };
  }
});

const block = (name: string, className: string, content: string) => Node.create({
  name,
  group: 'block',
  content,
  draggable: true,
  parseHTML: () => [{ tag: `div.${className}` }],
  renderHTML: () => ['div', { class: className, 'data-type': className }, 0]
});

const textBlock = (name: string, tag: string, className: string) => Node.create({
  name,
  content: 'text*',
  parseHTML: () => [{ tag: `${tag}.${className}` }],
  renderHTML: () => [tag, { class: className }, 0]
});

/** Used by the editor and for rendering on the server, both have to know the same nodes */
export const tiptapExtensions: Extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3, 4, 5] }, link: false, underline: false }),
  ImageWithClass.configure({ inline: true, allowBase64: true }),
  Link.configure({
    openOnClick: false,
    HTMLAttributes: { target: '_blank', rel: 'noopener noreferrer' }
  }),
  Table.configure({ resizable: true, HTMLAttributes: { class: 'tiptap-table' } }),
  TableRow,
  TableCell,
  TableHeader,
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  Underline,
  TextStyle,
  Color,
  Node.create({
    name: 'column',
    group: 'block',
    content: 'block+',
    parseHTML: () => [{ tag: 'div.column' }],
    renderHTML: () => ['div', { class: 'column' }, 0]
  }),
  block('twoColumnBlock', 'two-column-block', 'column column'),
  block('threeColumnBlock', 'three-column-block', 'column column column'),
  block('heroBlock', 'hero-block', 'heroTitle heroSubtitle'),
  textBlock('heroTitle', 'h1', 'hero-title').extend({ priority: 1000 }),
  textBlock('heroSubtitle', 'p', 'hero-subtitle').extend({ priority: 1000 })
];
