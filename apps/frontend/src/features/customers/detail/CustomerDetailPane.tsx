/** The open customer: header and people, what to do before a form, documents, then the details. */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from '../../../shared/toast';
import { customersApi } from '../model/customersApi';
import { errorText, personLabel, type DriveFile, type Household } from '../model/types';
import { usePerson, usePhoneFiles, useReadiness } from '../model/usePerson';
import { DocumentConflicts } from '../DocumentConflicts';
import { ConfirmDialog } from '../ui/Dialog';
import { BeforeForms } from './BeforeForms';
import { CustomerHeader } from './CustomerHeader';
import { DocumentsSection } from './DocumentsSection';
import { ExtractReviewDialog } from './ExtractReviewDialog';
import { PeopleTabs } from './PeopleTabs';
import { PhoneActionBar, PhoneSectionTabs, type PhoneTab } from './PhoneBars';
import { AddPersonDialog, RenameDialog } from './PersonDialogs';
import { ProfileSections } from './ProfileSections';
import { attention, buildProfile } from './profileModel';
import { ImportDialog, ShareDialog } from './ShareDialogs';
import { useProfileActions } from './useProfileActions';

type Modal = 'add' | 'rename' | 'share' | 'import' | 'deletePerson' | 'deleteFamily' | null;

export function CustomerDetailPane({ household, personParam, showBack, onBack, onSelectPerson, reloadHouseholds, onGone }: {
  household: Household;
  personParam: string | null;
  showBack: boolean;
  onBack: () => void;
  onSelectPerson: (id: string) => void;
  reloadHouseholds: () => Promise<void>;
  /** The whole phone was deleted. */
  onGone: () => void;
}) {
  const navigate = useNavigate();
  const people = household.persons;
  const selectedId = (personParam && people.some((p) => p.id === personParam) ? personParam : people[0]?.id) || '';
  const meta = people.find((p) => p.id === selectedId) || people[0];
  const name = personLabel(meta);

  const { person: loaded, error, reload } = usePerson(selectedId);
  // Never show (or save through) one person's profile under another person's tab.
  const person = loaded && loaded.id === selectedId ? loaded : null;
  const files = usePhoneFiles(household.phone);
  const readiness = useReadiness(household.phone);
  const [editing, setEditing] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const [modal, setModal] = useState<Modal>(null);
  const [fileToDelete, setFileToDelete] = useState<DriveFile | null>(null);
  // Phone only: one part of the profile at a time. Kept when switching people.
  const phone = showBack;
  const [tab, setTab] = useState<PhoneTab>('details');
  const show = (t: PhoneTab) => !phone || tab === t;

  useEffect(() => { setEditing(null); setOpenSections({}); }, [selectedId]);
  // On a phone the profile replaces the list: start screen readers and keyboards at its name.
  // Only when the screen opens; switching people with the tab arrows keeps focus on the tabs.
  useEffect(() => { if (showBack) document.getElementById('cx-customer-title')?.focus(); }, [showBack]);

  const model = useMemo(() => (person ? buildProfile(person.data) : null), [person]);
  const att = useMemo(() => (model ? attention(model.sections) : null), [model]);

  const actions = useProfileActions({
    personId: selectedId, personName: name, phone: household.phone,
    afterProfileChange: async () => {
      try { await reload(); } catch (e: any) { toast.error(e?.message || 'Saved, but the profile did not refresh.'); }
      void readiness.reload();
    },
    afterFilesChange: () => files.reload(),
    onSavedElsewhere: async (id) => { await reloadHouseholds(); onSelectPerson(id); void readiness.reload(); },
  });

  // Switching tabs further down the page starts the new tab at its top, under the stuck tabs.
  const openTab = (t: PhoneTab) => {
    setTab(t);
    const main = document.querySelector('main');
    const panel = document.getElementById('cx-phone-panel');
    if (!main || !panel) return;
    const stuck = (document.querySelector<HTMLElement>('.cx-appbar')?.offsetHeight || 0)
      + (document.querySelector<HTMLElement>('.cx-phone-tabs')?.offsetHeight || 0);
    const y = panel.getBoundingClientRect().top - main.getBoundingClientRect().top - stuck - 12;
    if (y < 0) main.scrollBy(0, y);
  };

  const jump = (key: string) => {
    // The section shows the field being edited even while its other empty fields stay hidden.
    const section = model?.sections.find((s) => s.fields.some((f) => f.key === key));
    if (!section) return;
    if (phone) setTab('details');
    setEditing(key);
    setFlash(key);
    window.setTimeout(() => setFlash((k) => (k === key ? null : k)), 1500);
    requestAnimationFrame(() => document.getElementById(`field-${key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  };

  const fail = (e: unknown, msg: string): never => { throw new Error(errorText(e, msg)); };

  return (
    <div className={`space-y-4 min-w-0 ${phone ? 'cx-phone' : ''}`} data-cx-ready={person ? 'true' : undefined}>
      <CustomerHeader
        name={name} phone={household.phone} relationship={meta?.relationship} people={people.length}
        compact={phone} onBack={onBack}
        onWhatsApp={() => navigate(`/app/whatsapp?phone=${encodeURIComponent(household.phone)}`)}
        onFiles={() => navigate(`/app/files?phone=${encodeURIComponent(household.phone)}`)}
        onShare={() => setModal('share')} onImport={() => setModal('import')} onRename={() => setModal('rename')}
        onDeletePerson={() => setModal('deletePerson')} onDeleteFamily={() => setModal('deleteFamily')}
      />
      <PeopleTabs people={people} selectedId={selectedId} onSelect={onSelectPerson} onAdd={() => setModal('add')} />

      {!person && !error ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading profile">
          <div className="hub-skel h-24" /><div className="hub-skel h-64" />
        </div>
      ) : error && !person ? (
        <div role="alert" className="hub-card p-5 text-center">
          <p className="text-[14px] font-semibold hub-ink">Could not load {name}'s profile</p>
          <p className="text-[13px] hub-muted mt-1">{error}</p>
          <button type="button" className="hub-btn mt-3" onClick={() => void reload()}>Try again</button>
        </div>
      ) : person && model && att ? (
        <>
          {phone && (
            <PhoneSectionTabs tab={tab} onTab={openTab}
              documents={files.files.filter((f) => f.personId === person.id).length}
              todo={att.missing.length + att.review.length} />
          )}
          <div className="cx-stack flex flex-col gap-4" {...(phone ? { id: 'cx-phone-panel', role: 'tabpanel', 'aria-labelledby': `cx-ptab-${tab}` } : {})}>
            {/* Disagreeing documents are about the details, so on a phone they head the Details tab. */}
            {/* Kept mounted while hidden, so its re-checks after an upload keep running. */}
            <div className="cx-span" style={show('details') ? undefined : { display: 'none' }}><DocumentConflicts personId={person.id} version={person} uploadCount={actions.uploadCount} /></div>
            {show('todo') && <BeforeForms missing={att.missing} review={att.review} forms={readiness.items} formsFailed={readiness.failed} onJump={jump} />}
            {show('documents') && (
              <DocumentsSection
                files={files.files} loading={files.loading} error={files.error} personId={person.id} personName={name}
                uploading={actions.uploading} extractingId={actions.extractingId} hideUpload={phone}
                onUpload={(f) => void actions.upload(f)} onExtract={(f) => void actions.extract(f)} onDelete={setFileToDelete}
              />
            )}
            {show('details') && (
              <ProfileSections
                sections={model.sections} flat={model.flat} editing={editing} flash={flash} open={openSections}
                onToggle={(id) => setOpenSections((o) => ({ ...o, [id]: !o[id] }))}
                onEdit={setEditing} onDone={(key) => setEditing((k) => (k === key ? null : k))} onSave={actions.saveField} onSaveMany={actions.saveFields}
              />
            )}
          </div>
        </>
      ) : null}

      {phone && (
        <PhoneActionBar uploading={actions.uploading}
          onWhatsApp={() => navigate(`/app/whatsapp?phone=${encodeURIComponent(household.phone)}`)}
          onFiles={() => navigate(`/app/files?phone=${encodeURIComponent(household.phone)}`)}
          onUpload={(f) => void actions.upload(f)} />
      )}

      <ExtractReviewDialog suggestions={actions.suggestions} phone={household.phone} saving={actions.savingExtract} error={actions.extractError}
        onClose={actions.closeExtract} onConfirm={(f, t) => void actions.confirmExtract(f, t)} />
      <AddPersonDialog open={modal === 'add'} onClose={() => setModal(null)} onAdd={async (n, rel) => {
        const r = await customersApi.createPerson({ phone: household.phone, name: n, relationship: rel }).catch((e) => fail(e, 'Not added. Try again.'));
        await reloadHouseholds(); setModal(null); onSelectPerson(r.id); toast.success(`${n} added`);
      }} />
      <RenameDialog open={modal === 'rename'} current={name} onClose={() => setModal(null)} onRename={async (n) => {
        await customersApi.rename(selectedId, n).catch((e) => fail(e, 'Not renamed. Try again.'));
        await reloadHouseholds(); await reload(); setModal(null); toast.success('Renamed');
      }} />
      <ShareDialog open={modal === 'share'} onClose={() => setModal(null)} personId={selectedId} personName={name} />
      <ImportDialog open={modal === 'import'} onClose={() => setModal(null)} onImported={() => void reloadHouseholds()} />
      <ConfirmDialog open={modal === 'deletePerson'} onClose={() => setModal(null)} danger confirmLabel={`Remove ${name}`}
        title={`Remove ${name}?`} body="Their profile details are removed. Files on this phone are not deleted."
        onConfirm={async () => {
          await customersApi.deletePerson(selectedId).catch((e) => fail(e, 'Not removed. Try again.'));
          const next = people.find((p) => p.id !== selectedId);
          await reloadHouseholds();
          if (next) onSelectPerson(next.id);
          toast.success(`${name} removed`);
        }} />
      <ConfirmDialog open={modal === 'deleteFamily'} onClose={() => setModal(null)} danger
        confirmLabel={people.length > 1 ? `Delete ${people.length} people` : 'Delete customer'}
        title={people.length > 1 ? `Delete everyone on ${household.phone}?` : `Delete ${name}?`}
        body={`${people.map((p) => personLabel(p)).join(', ')}: profile details are removed. Files received on this phone are not deleted.`}
        onConfirm={async () => {
          await customersApi.deleteHousehold(household.phone).catch((e) => fail(e, 'Not deleted. Try again.'));
          // Leave first: reloading while this customer is still open would flash "Customer not found".
          onGone(); toast.success('Deleted'); void reloadHouseholds();
        }} />
      <ConfirmDialog open={!!fileToDelete} onClose={() => setFileToDelete(null)} danger confirmLabel="Delete file"
        title="Delete this file?" body="The file is deleted from this customer's documents and the File Manager."
        onConfirm={async () => {
          const f = fileToDelete!;
          await customersApi.deleteFile(f.id).catch((e) => fail(e, 'Not deleted. Try again.'));
          files.setFiles((prev) => prev.filter((x) => x.id !== f.id));
          void files.reload();
        }} />
    </div>
  );
}
