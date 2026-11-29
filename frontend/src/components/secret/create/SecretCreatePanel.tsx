import { useEffect, useMemo, useRef, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview';
import { Button } from 'primereact/button';
import { Dropdown } from 'primereact/dropdown';
import { InputText } from 'primereact/inputtext';
import { Toast } from '../../shared/Toast';
import { VscCheck, VscCloudUpload, VscLock } from 'react-icons/vsc';
import { GetNamespaces } from '../../../../wailsjs/go/controller_app/App';
import type { models } from '../../../../wailsjs/go/models';
import { useT } from '../../../i18n/useT';
import { errText } from '../../../lib/errText';
import { TOAST_LIFE } from '../../../lib/toast';
import { markDirty } from '../../../lib/unsavedChanges';
import Segmented from '../../shared/Segmented';
import DockerConfigForm from '../../shared/dataEditor/DockerConfigForm';
import { nextEntryId, type Registry } from '../../shared/dataEditor/dataEditorModel';
import { pickFiles, readFiles, type PickedFile } from '../../shared/dataEditor/ValuePane';
import CreateReviewDialog from './CreateReviewDialog';
import { announceSecretCreated } from './createdEvent';
import DotEnvDialog from './DotEnvDialog';
import KeyRows from './KeyRows';
import MetadataFields from './MetadataFields';
import {
    KEY, RESERVED_KEYS, SECRET_TYPES, activeRows, draftFor, formProblems, hasProblems, initialForm, isDirty,
    placeFiles, upsertRows, withActiveRows, type FormProblems, type SecretForm, type SecretTypeId,
} from './secretCreateModel';
import { BasicAuthFields, SshAuthFields, TlsFields } from './TypedFields';

interface SecretCreatePanelParams {
    clusterName: string;
}

const PREFERRED_NAMESPACE = 'default';
// Examples, not UI text.
const NAME_EXAMPLE = 'my-secret';
const TYPE_EXAMPLE = 'example.com/my-type';

/** Problems shown before the first review attempt: what is wrong as typed, not what is still missing. */
const typedProblems = (p: FormProblems): FormProblems =>
    (p.name && p.name !== 'empty' ? { name: p.name } : {});

/**
 * The new-Secret form: a type, a name and namespace, that type's fields and
 * its extra keys, values typed or loaded from files. Like the editor's save,
 * it goes through a dry-run review; once the Secret exists the tab closes and
 * the Secrets list reports it.
 */
export default function SecretCreatePanel({ params, api }: IDockviewPanelProps<SecretCreatePanelParams>) {
    const t = useT();
    const clusterName = params.clusterName ?? '';
    const toast = useRef<Toast | null>(null);
    const [form, setForm] = useState<SecretForm>(() => initialForm(''));
    const [namespaces, setNamespaces] = useState<string[] | null>(null);
    const [nsError, setNsError] = useState<string | null>(null);
    const [reveal, setReveal] = useState(false);
    const [review, setReview] = useState<models.SecretDraft | null>(null);
    const [envOpen, setEnvOpen] = useState(false);
    const [dragging, setDragging] = useState(false);
    // DockerConfigForm reads its rows once and keeps them, so it stays mounted
    // (hidden) while another type is selected.
    const [dockerInitial] = useState<Registry[]>(() => [{ id: nextEntryId(), server: '', username: '', password: '', email: '' }]);

    useEffect(() => {
        let stale = false;
        GetNamespaces(clusterName)
            .then((list) => {
                if (stale) return;
                const names = (list ?? []).map((n) => n.name).sort((a, b) => a.localeCompare(b));
                setNamespaces(names);
                setForm((f) => (f.namespace !== '' ? f : { ...f, namespace: names.includes(PREFERRED_NAMESPACE) ? PREFERRED_NAMESPACE : names[0] ?? '' }));
            })
            .catch((e) => { if (!stale) { setNamespaces([]); setNsError(errText(e)); } });
        return () => { stale = true; };
    }, [clusterName]);

    const dirty = isDirty(form);
    useEffect(() => { markDirty(api.id, dirty); }, [api.id, dirty]);
    useEffect(() => () => markDirty(api.id, false), [api.id]);

    const problems = useMemo(() => formProblems(form), [form]);
    const shown = reveal ? problems : typedProblems(problems);
    const set = (patch: Partial<SecretForm>) => setForm((f) => ({ ...f, ...patch }));

    const notify = (summary: string, severity: 'success' | 'info' | 'error' = 'info', detail?: string) =>
        toast.current?.show({ severity, summary, detail, life: TOAST_LIFE[severity] });

    const reportPlaced = (added: number, replaced: number) => {
        if (added + replaced > 0) notify(t('panels:secretCreate.placed', { added, replaced }));
    };

    const addFiles = (files: PickedFile[]) => {
        if (files.length === 0) return;
        const r = placeFiles(form, files);
        setForm(r.form);
        reportPlaced(r.added, r.replaced);
    };

    const importEnv = (entries: { key: string; value: string }[]) => {
        const r = upsertRows(activeRows(form), entries.map((e) => ({ ...e, binary: false })));
        setForm(withActiveRows(form, r.rows));
        reportPlaced(r.added, r.replaced);
    };

    const openReview = () => {
        setReveal(true);
        if (!hasProblems(problems)) setReview(draftFor(form));
    };

    const onCreated = () => {
        announceSecretCreated({ clusterName, namespace: form.namespace, name: form.name });
        markDirty(api.id, false);
        setReview(null);
        api.close();
    };

    const onDrop = (e: React.DragEvent) => {
        e.preventDefault();
        setDragging(false);
        void readFiles(e.dataTransfer.files ?? []).then(addFiles);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            openReview();
        }
    };

    const typeInfo = SECRET_TYPES.find((x) => x.id === form.type)!;
    const rows = activeRows(form);
    const typed = form.type !== 'opaque' && form.type !== 'custom';

    return (
        <div className="sc" onKeyDown={onKeyDown}>
            <Toast ref={toast} position="bottom-right" />
            <div className="panel-toolbar">
                <span className="panel-toolbar__label">
                    <VscLock size={14} aria-hidden />
                    <span>{t('panels:secretCreate.title')}</span>
                </span>
            </div>

            <div
                className={`sc-body${dragging ? ' is-dragging' : ''}`}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
                onDrop={onDrop}
            >
                <div className="sc-layout">
                    <section className="sc-col sc-col--def dlg-form" aria-labelledby="sc-col-def">
                        <h4 id="sc-col-def" className="sc-section__title">{t('panels:secretCreate.col.definition')}</h4>
                        <div className="dlg-field">
                            <span className="dlg-label">{t('resources:column.type')}</span>
                            <div className="sc-types">
                                <Segmented<SecretTypeId>
                                    value={form.type}
                                    ariaLabel={t('resources:column.type')}
                                    options={SECRET_TYPES.map((x) => ({ value: x.id, label: t(`panels:secretCreate.type.${x.id}`) }))}
                                    onChange={(type) => set({ type })}
                                />
                            </div>
                            {typeInfo.k8s && <p className="dlg-note cell-mono">{typeInfo.k8s}</p>}
                        </div>

                        {form.type === 'custom' && (
                            <div className="dlg-field">
                                <label htmlFor="sc-custom-type" className="dlg-label">{t('panels:secretCreate.customType')}</label>
                                <InputText id="sc-custom-type" value={form.customType} onChange={(e) => set({ customType: e.target.value })}
                                    placeholder={TYPE_EXAMPLE} className="cell-mono" invalid={shown.customType !== undefined} />
                                {shown.customType && <p className="dlg-error">{t('panels:secretCreate.required')}</p>}
                            </div>
                        )}

                        <div className="sc-pair">
                            <div className="dlg-field">
                                <label htmlFor="sc-name" className="dlg-label">{t('resources:column.name')}</label>
                                <InputText id="sc-name" value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus
                                    placeholder={NAME_EXAMPLE} className="cell-mono" invalid={shown.name !== undefined} />
                                {shown.name && <p className="dlg-error">{t(`panels:secretCreate.name.${shown.name}`)}</p>}
                            </div>
                            <div className="dlg-field">
                                <label htmlFor="sc-namespace" className="dlg-label">{t('resources:column.namespace')}</label>
                                <Dropdown inputId="sc-namespace" value={form.namespace} options={namespaces ?? []} onChange={(e) => set({ namespace: e.value as string })}
                                    filter loading={namespaces === null} placeholder={t('panels:secretCreate.pickNamespace')} invalid={shown.namespace !== undefined} />
                                {nsError && <p className="dlg-error">{t('panels:secretCreate.namespacesFailed', { message: nsError })}</p>}
                                {shown.namespace && !nsError && <p className="dlg-error">{t('panels:secretCreate.required')}</p>}
                            </div>
                        </div>
                    </section>

                    <section className="sc-col sc-col--data dlg-form" aria-labelledby="sc-col-data">
                        <h4 id="sc-col-data" className="sc-section__title">{t('panels:secretCreate.col.data')}</h4>
                        {form.type === 'tls' && <TlsFields form={form} problems={shown} onChange={(tls) => set({ tls })} />}
                        {form.type === 'basic' && <BasicAuthFields form={form} problems={shown} onChange={(basic) => set({ basic })} />}
                        {form.type === 'ssh' && <SshAuthFields form={form} problems={shown} onChange={(ssh) => set({ ssh })} />}
                        {/* A bare wrapper carries `hidden`: .dlg-field's display: flex would override it. */}
                        <div hidden={form.type !== 'docker'}>
                            <div className="dlg-field">
                                <span className="dlg-label">{t('panels:secretCreate.docker.title')} <span className="dlg-label__hint">{KEY.docker}</span></span>
                                <DockerConfigForm initial={dockerInitial} readOnly={false}
                                    onChange={(json) => setForm((f) => ({ ...f, docker: { ...f.docker, json } }))} />
                                {shown.registry && <p className="dlg-error">{t('panels:secretCreate.docker.required')}</p>}
                            </div>
                        </div>

                        <KeyRows
                            title={t(typed ? 'panels:secretCreate.extraKeys' : 'panels:dataEditor.keys')}
                            hint={t(`panels:secretCreate.rowsHint.${form.type}`)}
                            rows={rows}
                            reserved={RESERVED_KEYS[form.type]}
                            onChange={(next) => setForm((f) => withActiveRows(f, next))}
                            onAddFiles={() => void pickFiles().then(addFiles)}
                            onImportEnv={() => setEnvOpen(true)}
                        />
                    </section>

                    <details className="sc-advanced sc-col--meta">
                        <summary>{t('panels:secretCreate.advanced')}</summary>
                        <MetadataFields
                            labels={form.labels}
                            annotations={form.annotations}
                            onLabels={(labels) => set({ labels })}
                            onAnnotations={(annotations) => set({ annotations })}
                            labelsInvalid={shown.labels !== undefined}
                            annotationsInvalid={shown.annotations !== undefined}
                        />
                    </details>
                </div>

                {dragging && (
                    <div className="sc-drop" aria-hidden>
                        <VscCloudUpload size={22} />
                        <span>{t('panels:secretCreate.drop')}</span>
                    </div>
                )}
            </div>

            <div className="sc-footer">
                <div className="sc-footer__inner">
                    {reveal && hasProblems(problems) && <span className="dlg-note">{t('panels:secretCreate.fixFirst')}</span>}
                    <Button label={t('panels:secretCreate.review.open')} icon={<VscCheck size={16} />} size="small"
                        title={t('panels:secretCreate.review.hint')} onClick={openReview} />
                </div>
            </div>

            <DotEnvDialog visible={envOpen} onHide={() => setEnvOpen(false)} onImport={importEnv} />
            {review && (
                <CreateReviewDialog visible onHide={() => setReview(null)} clusterName={clusterName} draft={review} onCreated={onCreated} />
            )}
        </div>
    );
}
