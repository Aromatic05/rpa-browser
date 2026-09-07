export const copyText = async (text: string): Promise<void> => {
    const clipboard = (window.navigator as Omit<Navigator, 'clipboard'> & {clipboard?: Clipboard}).clipboard;
    if (clipboard) {
        await clipboard.writeText(text);
        return;
    }
    const fallback = document.createElement('textarea');
    fallback.value = text;
    fallback.setAttribute('aria-hidden', 'true');
    fallback.style.position = 'fixed';
    fallback.style.opacity = '0';
    document.body.append(fallback);
    fallback.select();
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- fallback when the async Clipboard API is unavailable
    document.execCommand('copy');
    fallback.remove();
};
