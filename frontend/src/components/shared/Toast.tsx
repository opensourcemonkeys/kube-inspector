// eslint-disable-next-line no-restricted-imports -- the one place PrimeReact's Toast is imported
import { Toast as PrimeToast, type ToastMessage, type ToastProps } from 'primereact/toast';
import { forwardRef, useImperativeHandle, useRef } from 'react';
import { TONE_ICON, type LampTone } from './StatusLamp';

/** The ref type callers already use: `useRef<Toast>(null)`. */
export type Toast = PrimeToast;

const TONE_OF: Partial<Record<NonNullable<ToastMessage['severity']>, LampTone>> = {
    success: 'ok',
    info: 'info',
    warn: 'warn',
    error: 'err',
};

// One element per tone, made once: `remove` matches messages with a deep
// compare, so the icon added to a message has to be the same every time.
const ICONS = Object.fromEntries(
    (Object.keys(TONE_ICON) as LampTone[]).map((tone) => {
        const Icon = TONE_ICON[tone];
        return [tone, <Icon key={tone} className="p-toast-message-icon" aria-hidden="true" />];
    }),
) as Record<LampTone, JSX.Element>;

function one(m: ToastMessage): ToastMessage {
    if (m.icon) return m;
    return { ...m, icon: ICONS[(m.severity && TONE_OF[m.severity]) || 'idle'] };
}

/** Adds the state's icon (StatusLamp's `TONE_ICON`) to each message that has none. */
export function withIcon(message: ToastMessage | ToastMessage[]): ToastMessage | ToastMessage[] {
    return Array.isArray(message) ? message.map(one) : one(message);
}

/**
 * PrimeReact's Toast with the app's state icons. PrimeReact 10 takes an icon
 * only per message, so this wraps the ref and adds it on the way in; callers
 * use it exactly like `primereact/toast` (the lint rule keeps them here).
 */
export const Toast = forwardRef<PrimeToast, ToastProps>(function Toast(props, ref) {
    const inner = useRef<PrimeToast>(null);
    useImperativeHandle(ref, () => ({
        show: (m: ToastMessage | ToastMessage[]) => inner.current?.show(withIcon(m)),
        replace: (m: ToastMessage | ToastMessage[]) => inner.current?.replace(withIcon(m)),
        remove: (m: ToastMessage | ToastMessage[]) => inner.current?.remove(withIcon(m)),
        clear: () => inner.current?.clear(),
        getElement: () => inner.current?.getElement() ?? null,
    }) as unknown as PrimeToast, []);
    return <PrimeToast ref={inner} {...props} />;
});
