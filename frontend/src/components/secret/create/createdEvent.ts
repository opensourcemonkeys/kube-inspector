/**
 * The new-Secret tab closes itself once the Secret exists, taking its own
 * toast with it, so it tells the Secrets list instead, which shows the
 * notice and reloads. In-window only: a list in another window still picks
 * the Secret up on its next poll.
 */
export interface SecretCreated { clusterName: string; namespace: string; name: string }

const EVENT = 'kube-ins:secret-created';

export function announceSecretCreated(detail: SecretCreated): void {
    window.dispatchEvent(new CustomEvent<SecretCreated>(EVENT, { detail }));
}

export function onSecretCreated(handler: (detail: SecretCreated) => void): () => void {
    const listener = (e: Event) => handler((e as CustomEvent<SecretCreated>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
}
