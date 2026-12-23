// WebKit offers passkeys only to apps with a special permission from Apple. On Google's
// and Apple's sign-in pages, hand the request to the app, which talks to the phone itself.
(() => {
  const origins = ['https://accounts.google.com', 'https://appleid.apple.com']
  if (!origins.includes(location.origin) || !navigator.credentials) return
  const app = window.webkit?.messageHandlers?.passkey
  if (!app || !window.PublicKeyCredential) return

  const encode = source => {
    const bytes = ArrayBuffer.isView(source)
      ? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
      : new Uint8Array(source)
    let text = ''
    for (const byte of bytes) text += String.fromCharCode(byte)
    return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
  }
  const decode = text =>
    Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)).buffer
  const dress = (prototype, values) => Object.create(prototype, Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, { value, enumerable: true }])))

  const credential = json => {
    const { blob } = json.clientExtensionResults.largeBlob ?? {}
    const extensions = blob === undefined ? {} : { largeBlob: { blob: decode(blob) } }
    const { clientDataJSON, authenticatorData, signature, userHandle } = json.response
    return dress(PublicKeyCredential.prototype, {
      id: json.id,
      rawId: decode(json.id),
      type: 'public-key',
      authenticatorAttachment: 'cross-platform',
      response: dress(AuthenticatorAssertionResponse.prototype, {
        clientDataJSON: decode(clientDataJSON),
        authenticatorData: decode(authenticatorData),
        signature: decode(signature),
        userHandle: userHandle ? decode(userHandle) : null,
      }),
      getClientExtensionResults: () => extensions,
      toJSON: () => json,
    })
  }

  // On the prototype: WebKit may recreate the `navigator.credentials` object and lose changes to it.
  const original = CredentialsContainer.prototype.get
  const get = async function (options) {
    const key = options?.publicKey
    // Conditional requests only fill suggestions into a text field; they must not open a window.
    if (!key || options.mediation === 'conditional') return original.call(this, options)
    const { signal } = options
    signal?.throwIfAborted()
    const request = JSON.stringify({
      challenge: encode(key.challenge),
      rpId: key.rpId ?? location.hostname,
      userVerification: key.userVerification ?? 'preferred',
      largeBlobRead: key.extensions?.largeBlob?.read === true,
      allowCredentials: (key.allowCredentials ?? []).map(c => ({ type: c.type, id: encode(c.id) })),
    })
    const cancel = () => app.postMessage('cancel').catch(() => {})
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      return credential(JSON.parse(await app.postMessage(request)))
    } catch (error) {
      signal?.throwIfAborted()
      throw new DOMException(error?.message ?? String(error), 'NotAllowedError')
    } finally {
      signal?.removeEventListener('abort', cancel)
    }
  }
  Object.defineProperty(CredentialsContainer.prototype, 'get', { value: get, configurable: true, writable: true })
})()
