import { MAX_FIELD_NAME_CHARS, MAX_FIELD_OPTIONS, type FormField } from '@libertino/contracts';

// Fillable PDF forms, read and filled in the browser with pdf-lib. The PDF itself never leaves this device.

export type FormValues = Record<string, string | boolean>;

const loadPdfLib = () => import('pdf-lib');

// The form's fields that can be filled with text, a check or a choice. Buttons and signature boxes are left out,
// and so are names too long to send.
export const readFormFields = async (bytes: ArrayBuffer): Promise<FormField[]> => {
  const { PDFDocument, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } = await loadPdfLib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  return doc
    .getForm()
    .getFields()
    .flatMap((field): FormField[] => {
      const name = field.getName();
      if (name.length > MAX_FIELD_NAME_CHARS) return [];
      if (field instanceof PDFTextField) return [{ name, type: 'text' }];
      if (field instanceof PDFCheckBox) return [{ name, type: 'checkbox' }];
      if (field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup) {
        return [{ name, type: 'choice', options: field.getOptions().slice(0, MAX_FIELD_OPTIONS) }];
      }
      return [];
    });
};

// A copy of the PDF with the values written into its fields. The fields stay editable.
export const fillPdf = async (bytes: ArrayBuffer, values: FormValues): Promise<Uint8Array> => {
  const { PDFDocument, PDFCheckBox, PDFDropdown, PDFOptionList, PDFRadioGroup, PDFTextField } = await loadPdfLib();
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const form = doc.getForm();
  form.getFields().forEach((field) => {
    const value = values[field.getName()];
    if (value === undefined || value === '') return;
    if (field instanceof PDFTextField && typeof value === 'string') field.setText(value);
    if (field instanceof PDFCheckBox && typeof value === 'boolean') {
      if (value) field.check();
      else field.uncheck();
    }
    const choice = field instanceof PDFDropdown || field instanceof PDFOptionList || field instanceof PDFRadioGroup ? field : null;
    if (choice && typeof value === 'string' && choice.getOptions().includes(value)) choice.select(value);
  });
  return doc.save();
};

// A ".pdf" ending in any case: "intake.PDF" matches; "intake.pdf.txt" does not.
// Try it: https://regex101.com/?regex=%5C.pdf%24&flags=i&testString=intake.PDF
const PDF_ENDING = /\.pdf$/i;

// "intake.pdf" becomes "intake-filled.pdf".
export const filledName = (name: string) => `${name.replace(PDF_ENDING, '')}-filled.pdf`;
