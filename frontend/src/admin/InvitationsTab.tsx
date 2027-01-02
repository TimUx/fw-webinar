import { useState } from 'react';
import { Link2, Mail, Trash2 } from 'lucide-react';
import type { AdminWebinar, Invitation } from '../../../shared/types.ts';
import { api } from '../common/api.ts';
import { useLoad } from '../common/useLoad.ts';
import { parsePeople } from './people.ts';
import { copyText, formatDate, Loading, useAction, useConfirm, useToast } from './ui.tsx';

function describe(invitation: Invitation): string {
  if (invitation.passed) return 'Bestanden';
  if (invitation.passed === false) return 'Nicht bestanden';
  return invitation.sentAt ? `Eingeladen am ${formatDate(invitation.sentAt)}` : 'Noch nicht verschickt';
}

export function InvitationsTab({ webinar, show }: { webinar: AdminWebinar; show: (webinar: AdminWebinar) => void }) {
  const path = `/admin/webinars/${webinar.id}`;
  const { data: invitations, error, reload } = useLoad(() => api<Invitation[]>(`${path}/invitations`), webinar.id);
  const { busy, run } = useAction();
  const toast = useToast();
  const [ask, confirmDialog] = useConfirm();
  const [text, setText] = useState('');
  const people = parsePeople(text);
  const online = webinar.publishedAt !== null && webinar.active;

  const add = () => run(async () => {
    const { created, skipped } = await api<{ created: number; skipped: number }>(`${path}/invitations`, { body: { people } });
    setText('');
    reload();
    toast(`${created} hinzugefügt${skipped > 0 ? `, ${skipped} waren schon in der Liste` : ''}`);
  });
  const send = (list: Invitation[]) => run(async () => {
    if (!await ask({
      title: 'Einladungen verschicken?', action: 'Verschicken',
      text: list.length === 1 ? `Die E-Mail geht an ${list[0].name} (${list[0].email}).` : `Die E-Mail geht an ${list.length} Personen.`
    })) return;
    await api(`${path}/invitations/send`, { body: { ids: list.map(({ id }) => id) } });
    toast('Die E-Mails werden verschickt.');
    setTimeout(reload, 3000);
  });
  const remove = (invitation: Invitation) => run(async () => {
    if (!await ask({ title: 'Einladung löschen?', action: 'Löschen', text: `Der Link von ${invitation.name} funktioniert danach nicht mehr. Ergebnisse bleiben erhalten.` })) return;
    await api(`${path}/invitations/${invitation.id}`, { method: 'DELETE' });
    reload();
  });
  const setInviteOnly = (inviteOnly: boolean) => run(async () =>
    show({ ...webinar, inviteOnly: (await api<AdminWebinar>(path, { method: 'PATCH', body: { inviteOnly } })).inviteOnly }));
  const unsent = invitations?.filter(({ sentAt, passed }) => !sentAt && passed === null) ?? [];
  const passed = invitations?.filter(invitation => invitation.passed).length ?? 0;

  return (
    <div className="narrow">
      <p>Jede Person bekommt einen eigenen Link. So siehst du, wer das Webinar schon bestanden hat.</p>
      <label className="check"><input type="checkbox" checked={webinar.inviteOnly} disabled={busy} onChange={event => setInviteOnly(event.target.checked)} /><span>Teilnahme nur mit persönlicher Einladung</span></label>
      <label className="field">
        <span>Personen hinzufügen</span>
        <textarea className="input" rows={4} value={text} placeholder={'Kim Beispiel; kim@example.org\nAlex Muster; alex@example.org'} onChange={event => setText(event.target.value)} />
        <small>Eine Person je Zeile mit Name und E-Mail-Adresse. Auch aus Excel kopiert.</small>
      </label>
      <div><button className="button" onClick={add} disabled={busy || people.length === 0}>{people.length > 1 ? `${people.length} Personen hinzufügen` : 'Hinzufügen'}</button></div>
      {!online && <p className="notice">Die Links funktionieren erst, wenn das Webinar veröffentlicht und sichtbar ist.</p>}
      {!invitations ? <Loading error={error} onRetry={reload} /> : invitations.length > 0 && (
        <>
          <div className="row between">
            <h2>{passed} von {invitations.length} haben bestanden</h2>
            <button className="button primary" onClick={() => send(unsent)} disabled={busy || !online || unsent.length === 0}><Mail aria-hidden /> {unsent.length} offene verschicken</button>
          </div>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>E-Mail</th><th>Stand</th><th><span className="visually-hidden">Aktionen</span></th></tr></thead>
              <tbody>
                {invitations.map(invitation => (
                  <tr key={invitation.id}>
                    <td>{invitation.name}</td><td>{invitation.email}</td><td>{describe(invitation)}</td>
                    <td className="row tight nowrap">
                      <button className="button quiet icon small" title="Link kopieren" aria-label={`Link von ${invitation.name} kopieren`} onClick={() => run(async () => { await copyText(invitation.url); toast('Link kopiert'); })}><Link2 aria-hidden /></button>
                      <button className="button quiet icon small" title="E-Mail schicken" aria-label={`E-Mail an ${invitation.name} schicken`} disabled={busy || !online} onClick={() => send([invitation])}><Mail aria-hidden /></button>
                      <button className="button quiet icon small danger" title="Löschen" aria-label={`Einladung von ${invitation.name} löschen`} disabled={busy} onClick={() => remove(invitation)}><Trash2 aria-hidden /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {confirmDialog}
    </div>
  );
}
