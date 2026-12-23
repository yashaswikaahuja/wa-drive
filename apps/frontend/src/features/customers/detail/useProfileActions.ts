/**
 * Writes for the open profile: field edits, uploads, reading a document and saving what was read.
 * Each write throws an Error with a plain message so the control that started it can show it.
 */
import { useState } from 'react';
import type { ExtractSaveTarget } from '../../../shared/ExtractProfileTarget';
import { toast } from '../../../shared/toast';
import { customersApi } from '../model/customersApi';
import { errorText, type DriveFile } from '../model/types';

const manual = (value: string) => ({ value, source: 'manual', confidence: 1 });

export function useProfileActions({ personId, personName, phone, afterProfileChange, afterFilesChange, onSavedElsewhere }: {
  personId: string;
  personName: string;
  phone: string;
  afterProfileChange: () => Promise<void> | void;
  afterFilesChange: () => Promise<void> | void;
  /** The server filed extracted values under another (or a new) person of this phone. */
  onSavedElsewhere: (personId: string) => Promise<void> | void;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadCount, setUploadCount] = useState(0);
  const [extractingId, setExtractingId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, any> | null>(null);
  const [savingExtract, setSavingExtract] = useState(false);
  const [extractError, setExtractError] = useState('');

  const saveFields = async (fields: Record<string, any>) => {
    try { await customersApi.saveFields(personId, fields); } catch (e) { throw new Error(errorText(e, 'Not saved. Check the connection and try again.')); }
    await afterProfileChange();
  };
  const saveField = (key: string, value: string) => saveFields({ [key]: manual(value) });

  const upload = async (file: File) => {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('phone', phone);
      fd.append('personName', personName);
      // Uploaded on this person's page: file it under them (the File Manager does the same).
      fd.append('personId', personId);
      await customersApi.upload(fd);
      setUploadCount((n) => n + 1);
      toast.success(`Uploaded for ${personName}. Details are read in the background.`);
      await afterFilesChange();
    } catch (e) {
      toast.error(errorText(e, 'Upload failed. Try again.'));
    } finally {
      setUploading(false);
    }
  };

  const extract = async (f: DriveFile) => {
    setExtractingId(f.id); setExtractError('');
    try { setSuggestions(await customersApi.extract(f.id)); } catch (e) { toast.error(errorText(e, 'Could not read this document.')); } finally { setExtractingId(null); }
  };

  const confirmExtract = async (accepted: Record<string, any>, target: ExtractSaveTarget) => {
    if (target.chooseProfile && !target.chosenPersonId) { setExtractError('Pick who these details belong to, or untick the choice.'); return; }
    setSavingExtract(true); setExtractError('');
    try {
      const docType = accepted?.document_type?.value || accepted?.document_type || undefined;
      const fields: Record<string, any> = {};
      for (const [k, v] of Object.entries(accepted)) {
        if (k === 'document_type' || k === 'needs_type') continue;
        const base = v && typeof v === 'object' ? { ...v } : { value: v };
        fields[k] = { ...base, source: 'document_corrected', documentType: base.documentType || docType };
      }
      const name = fields?.name?.value || fields?.account_holder_name?.value || '';
      // A person picked by hand gets exactly these values; otherwise the server may file them
      // under the family member whose name matches the document.
      const forceId = target.chooseProfile ? target.chosenPersonId! : personId;
      const r = await customersApi.saveExtracted(forceId, { fields, phone, name, createIfMissing: !target.chooseProfile });
      setSuggestions(null);
      const savedId = r?.id || forceId;
      if (savedId !== personId) {
        toast.success(target.chooseProfile ? `Saved to ${target.chosenLabel || 'the chosen person'}`
          : r?.created ? `New profile made for ${r.name || name}: the name did not match ${personName}` : `Saved to ${r?.name || 'the matching person'}`);
        await onSavedElsewhere(savedId);
      } else {
        toast.success('Saved');
        await afterProfileChange();
      }
    } catch (e) {
      setExtractError(errorText(e, 'Not saved. Try again.'));
    } finally {
      setSavingExtract(false);
    }
  };

  return {
    saveField, saveFields, upload, uploading, uploadCount,
    extract, extractingId, suggestions, closeExtract: () => { setSuggestions(null); setExtractError(''); }, confirmExtract, savingExtract, extractError,
  };
}
