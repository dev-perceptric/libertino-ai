'use client';
import { useState, type ChangeEvent } from 'react';
import { MAX_FORM_FIELDS, MAX_FORM_PDF_BYTES, type FormField, type Specialty } from '@libertino/contracts';
import { Download, FileCheck2, FileInput, FileText, PenLine, Shapes, Sparkles, TextCursorInput, Upload } from 'lucide-react';
import { fillForm } from '@/lib/scribeApi';
import { Badge, Empty, Th } from './ui';
import { filledName, fillPdf, readFormFields, type FormValues } from '@/lib/pdfForm';

type Loaded = { name: string; bytes: ArrayBuffer; fields: FormField[] };
type Status = 'idle' | 'reading' | 'filling' | 'filled';

const BYTES_PER_KB = 1024;
const BYTES_PER_MB = BYTES_PER_KB * BYTES_PER_KB;

// Fills the clinician's own fillable PDF from the visit. The PDF stays in the browser; only its field names go
// to the server.
export function PdfFormPanel({ note, specialty }: { note: string; specialty: Specialty }) {
  const [form, setForm] = useState<Loaded | null>(null);
  const [values, setValues] = useState<FormValues>({});
  const [status, setStatus] = useState<Status>('idle');
  const [error, setError] = useState('');
  const [download, setDownload] = useState<{ url: string; name: string } | null>(null);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const picker = event.currentTarget;
    const file = picker.files?.[0];
    // Clearing the picker lets the same file be chosen again.
    picker.value = '';
    if (!file) return;
    setError('');
    setForm(null);
    setValues({});
    setDownload(null);
    if (file.size > MAX_FORM_PDF_BYTES) {
      setError(`That PDF is over ${MAX_FORM_PDF_BYTES / BYTES_PER_MB} MB.`);
      return;
    }
    setStatus('reading');
    try {
      const bytes = await file.arrayBuffer();
      const fields = await readFormFields(bytes);
      if (fields.length === 0) setError("This PDF has no fields to fill. Libertino can fill PDFs made as forms (with boxes you can type in).");
      else setForm({ name: file.name, bytes, fields });
    } catch {
      setError("Couldn't open that PDF. It may be damaged or locked.");
    } finally {
      setStatus('idle');
    }
  };

  const fill = async () => {
    if (!form) return;
    setError('');
    setStatus('filling');
    try {
      setValues(await fillForm({ note, specialty, fields: form.fields.slice(0, MAX_FORM_FIELDS) }));
      setStatus('filled');
    } catch {
      setError("Couldn't fill the form. Try again in a moment.");
      setStatus('idle');
    }
  };

  const save = async () => {
    if (!form) return;
    const bytes = await fillPdf(form.bytes, values);
    if (download) URL.revokeObjectURL(download.url);
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    setDownload({ url, name: filledName(form.name) });
  };

  const set = (name: string, value: string | boolean) => {
    setValues((current) => ({ ...current, [name]: value }));
    setDownload(null);
  };

  const filledCount = Object.values(values).filter((value) => value !== '').length;

  const picker = (
    <label className="sc-btn sc-file">
      <Upload aria-hidden="true" />
      {form ? 'Choose another PDF' : 'Choose a PDF form'}
      <input type="file" accept="application/pdf,.pdf" onChange={choose} />
    </label>
  );

  return (
    <section className="sc-form sc-pdf" aria-labelledby="pdf-title">
      <h2 id="pdf-title" className="sr-only">
        PDF forms
      </h2>
      {status === 'reading' ? <p className="sc-fine">Reading the form</p> : null}
      {error ? (
        <p className="sc-error" role="alert">
          {error}
        </p>
      ) : null}
      {form ? (
        <>
          <div className="sc-toolbar">
            <span className="sc-name">
              <span className="sc-kind-icon" aria-hidden="true">
                <FileText />
              </span>
              <b>{form.name}</b>
            </span>
            <Badge>{form.fields.length} fields</Badge>
            {status === 'filled' ? <Badge tone="green">{filledCount} filled from the visit</Badge> : null}
            <span className="grow" />
            {picker}
            <button className={`sc-btn${status === 'filled' ? '' : ' act'}`} type="button" onClick={fill} disabled={status === 'filling'}>
              <Sparkles aria-hidden="true" />
              {status === 'filling' ? 'Filling' : 'Fill from this visit'}
            </button>
          </div>
          <div className="sc-table-wrap">
            <table className="sc-table sc-pdf-fields">
              <thead>
                <tr>
                  <Th icon={TextCursorInput}>Field</Th>
                  <Th icon={Shapes}>Type</Th>
                  <Th icon={PenLine}>Value</Th>
                </tr>
              </thead>
              <tbody>
                {form.fields.map((field) => (
                  <tr key={field.name}>
                    <td>
                      <label className="sc-field-name" htmlFor={`pdf-${field.name}`}>
                        {field.name}
                      </label>
                    </td>
                    <td>
                      <Badge tone="kind">{FIELD_TYPE[field.type]}</Badge>
                    </td>
                    <td>
                      <FieldInput field={field} value={values[field.name]} onChange={(value) => set(field.name, value)} disabled={status !== 'filled'} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {status === 'filled' ? (
            <div className="sc-toolbar">
              <p className="sc-fine grow">Check every field. Names, dates of birth and IDs are left for you to fill.</p>
              {download ? (
                <a className="sc-btn" href={download.url} download={download.name}>
                  <Download aria-hidden="true" />
                  Download {download.name}
                </a>
              ) : null}
              <button className="sc-btn act" type="button" onClick={save}>
                <FileCheck2 aria-hidden="true" />
                Make the filled PDF
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <div className="sc-card">
          <Empty icon={FileInput} title="Fill a PDF form" line="Add a fillable PDF. Libertino fills what this visit answers. The PDF stays on this device." compact action={picker} />
        </div>
      )}
    </section>
  );
}

const FIELD_TYPE: Record<FormField['type'], string> = { text: 'Text', checkbox: 'Checkbox', choice: 'Choice' };

type FieldProps = { field: FormField; value: string | boolean | undefined; onChange: (value: string | boolean) => void; disabled: boolean };

function FieldInput({ field, value, onChange, disabled }: FieldProps) {
  const id = `pdf-${field.name}`;
  if (field.type === 'checkbox') {
    return <input id={id} type="checkbox" checked={value === true} onChange={(event) => onChange(event.target.checked)} disabled={disabled} />;
  }
  if (field.type === 'choice') {
    return (
      <select id={id} className="sc-cell-input" value={typeof value === 'string' ? value : ''} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
        <option value="">None</option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      id={id}
      type="text"
      className={`sc-cell-input${value ? ' filled' : ''}`}
      value={typeof value === 'string' ? value : ''}
      onChange={(event) => onChange(event.target.value)}
      disabled={disabled}
    />
  );
}
