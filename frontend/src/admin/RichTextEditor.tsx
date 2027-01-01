import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Columns2, Heading1, Heading2, Image as ImageIcon, Italic, Link as LinkIcon,
  List, ListOrdered, Redo2, Table as TableIcon, Trash2, Underline as UnderlineIcon, Undo2
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { tiptapExtensions } from '../../../shared/tiptap.ts';
import type { TiptapNode } from '../../../shared/types.ts';
import { uploadFile } from '../common/api.ts';
import { FileButton, useAction } from './ui.tsx';

const COLORS = [['', 'Schwarz'], ['#b3261e', 'Rot'], ['#1d6b3a', 'Grün'], ['#1f4e8c', 'Blau'], ['#555d64', 'Grau']];
const IMAGE_SIZES = [['img-small', 'Klein'], ['img-medium', 'Mittel'], ['img-large', 'Groß'], ['img-full', 'Volle Breite']];

interface Props {
  webinarId: string;
  content: TiptapNode | null;
  disabled: boolean;
  onChange: (content: TiptapNode) => void;
}

export function RichTextEditor({ webinarId, content, disabled, onChange }: Props) {
  const editor = useEditor({
    extensions: tiptapExtensions,
    content,
    editable: !disabled,
    editorProps: { attributes: { class: 'slide-text', 'aria-label': 'Inhalt der Folie', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor: current }) => onChange(current.getJSON() as TiptapNode)
  }, [disabled]);
  return (
    <div className="rich-text">
      <Toolbar editor={editor} webinarId={webinarId} />
      <div className="slide-frame"><EditorContent editor={editor} /></div>
    </div>
  );
}

function Toolbar({ editor, webinarId }: { editor: Editor; webinarId: string }) {
  const { busy, run } = useAction();
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      editable: current.isEditable,
      bold: current.isActive('bold'),
      italic: current.isActive('italic'),
      underline: current.isActive('underline'),
      h1: current.isActive('heading', { level: 1 }),
      h2: current.isActive('heading', { level: 2 }),
      bullet: current.isActive('bulletList'),
      ordered: current.isActive('orderedList'),
      link: current.isActive('link'),
      table: current.isActive('table'),
      columns: current.isActive('column'),
      image: current.isActive('image') ? String(current.getAttributes('image').class) : null,
      align: (['center', 'right'] as const).find(textAlign => current.isActive({ textAlign })) ?? 'left',
      color: String(current.getAttributes('textStyle').color ?? ''),
      undo: current.can().undo(),
      redo: current.can().redo()
    })
  });
  const chain = () => editor.chain().focus();
  const button = (label: string, Icon: LucideIcon, action: () => void, active?: boolean, enabled = true) => (
    <button type="button" className="button quiet icon small" aria-label={label} title={label} aria-pressed={active} disabled={!state.editable || !enabled} onClick={action}><Icon aria-hidden /></button>
  );
  const setLink = () => {
    const url = window.prompt('Adresse des Links (leer entfernt ihn):', editor.getAttributes('link').href ?? 'https://');
    if (url === null) return;
    if (url.trim() && url.trim() !== 'https://') chain().extendMarkRange('link').setLink({ href: url.trim() }).run();
    else chain().extendMarkRange('link').unsetLink().run();
  };
  const addColumns = () => {
    const column = { type: 'column', content: [{ type: 'paragraph' }] };
    chain().insertContent({ type: 'twoColumnBlock', content: [column, column] }).run();
  };
  const addImage = (file: File) => run(async () => {
    const { url } = await uploadFile<{ url: string }>(`/admin/webinars/${webinarId}/images`, file);
    chain().setImage({ src: url, alt: file.name.replace(/\.[^.]+$/, '') }).run();
  });
  return (
    <div className="toolbar" role="toolbar" aria-label="Formatierung">
      {button('Rückgängig', Undo2, () => chain().undo().run(), undefined, state.undo)}
      {button('Wiederholen', Redo2, () => chain().redo().run(), undefined, state.redo)}
      <i />
      {button('Große Überschrift', Heading1, () => chain().toggleHeading({ level: 1 }).run(), state.h1)}
      {button('Überschrift', Heading2, () => chain().toggleHeading({ level: 2 }).run(), state.h2)}
      {button('Fett', Bold, () => chain().toggleBold().run(), state.bold)}
      {button('Kursiv', Italic, () => chain().toggleItalic().run(), state.italic)}
      {button('Unterstrichen', UnderlineIcon, () => chain().toggleUnderline().run(), state.underline)}
      <select
        aria-label="Textfarbe" value={COLORS.some(([color]) => color === state.color) ? state.color : ''} disabled={!state.editable}
        onChange={event => (event.target.value ? chain().setColor(event.target.value).run() : chain().unsetColor().run())}
      >{COLORS.map(([color, label]) => <option key={color} value={color}>{label}</option>)}</select>
      <i />
      {button('Aufzählung', List, () => chain().toggleBulletList().run(), state.bullet)}
      {button('Nummerierte Liste', ListOrdered, () => chain().toggleOrderedList().run(), state.ordered)}
      {button('Linksbündig', AlignLeft, () => chain().setTextAlign('left').run(), state.align === 'left')}
      {button('Zentriert', AlignCenter, () => chain().setTextAlign('center').run(), state.align === 'center')}
      {button('Rechtsbündig', AlignRight, () => chain().setTextAlign('right').run(), state.align === 'right')}
      <i />
      <FileButton className="button quiet small" accept=".png,.jpg,.jpeg,.gif,.webp" onFile={addImage} disabled={busy || !state.editable}><ImageIcon aria-hidden /> Bild</FileButton>
      {button('Link', LinkIcon, setLink, state.link)}
      {button('Zwei Spalten', Columns2, addColumns, undefined, !state.columns)}
      {button('Tabelle', TableIcon, () => chain().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(), undefined, !state.table)}
      {state.image !== null && (
        <select aria-label="Bildgröße" value={state.image} onChange={event => chain().updateAttributes('image', { class: event.target.value }).run()}>
          {IMAGE_SIZES.map(([name, label]) => <option key={name} value={name}>{label}</option>)}
        </select>
      )}
      {state.table && (
        <>
          <button type="button" className="button quiet small" onClick={() => chain().addRowAfter().run()}>+ Zeile</button>
          <button type="button" className="button quiet small" onClick={() => chain().addColumnAfter().run()}>+ Spalte</button>
          <button type="button" className="button quiet small" onClick={() => chain().deleteRow().run()}>− Zeile</button>
          <button type="button" className="button quiet small" onClick={() => chain().deleteColumn().run()}>− Spalte</button>
          {button('Tabelle löschen', Trash2, () => chain().deleteTable().run())}
        </>
      )}
    </div>
  );
}
