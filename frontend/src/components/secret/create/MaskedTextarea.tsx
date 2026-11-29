import { useState } from 'react';
import { InputTextarea } from 'primereact/inputtextarea';
import { VscEye, VscEyeClosed } from 'react-icons/vsc';
import { useT } from '../../../i18n/useT';
import RowAction from '../../shared/RowAction';

const NO_AUTOFILL = 'off';

/**
 * A multi-line secret value, drawn as dots until asked for. A textarea, not a
 * password input: a pasted PEM key or properties file must keep its line breaks.
 */
export default function MaskedTextarea({ value, onChange, id, rows = 3, invalid, placeholder, masked = true }: {
    value: string;
    onChange: (v: string) => void;
    id?: string;
    rows?: number;
    invalid?: boolean;
    placeholder?: string;
    /** false: an open field (a certificate is not secret). */
    masked?: boolean;
}) {
    const t = useT();
    const [shown, setShown] = useState(false);
    const hidden = masked && !shown;
    return (
        <span className="sc-masked">
            <InputTextarea
                id={id}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                rows={rows}
                autoResize
                spellCheck={false}
                autoComplete={NO_AUTOFILL}
                invalid={invalid}
                placeholder={placeholder}
                className={`cell-mono${hidden && value ? ' is-masked' : ''}`}
            />
            {masked && (
                <RowAction icon={shown ? <VscEyeClosed size={15} /> : <VscEye size={15} />}
                    label={t(shown ? 'panels:dataEditor.hide' : 'panels:dataEditor.show')} onClick={() => setShown((v) => !v)} />
            )}
        </span>
    );
}
