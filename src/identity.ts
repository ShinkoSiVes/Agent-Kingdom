import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto'

// A signed message. The counter stops an old message from being sent again
export interface Envelope {
  from: string
  taskId: string
  counter: number
  body: string
  signature: string
}

export interface KeyPair {
  publicKey: string
  privateKey: string
}

export function makeKeys(): KeyPair {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  }
}

// The exact text that gets signed. Changing any field breaks the signature
function signedText(message: Omit<Envelope, 'signature'>): Buffer {
  return Buffer.from(JSON.stringify([message.from, message.taskId, message.counter, message.body]))
}

export function signMessage(message: Omit<Envelope, 'signature'>, privateKey: string): Envelope {
  const signature = sign(null, signedText(message), createPrivateKey(privateKey)).toString('base64')
  return { ...message, signature }
}

export function isSignedBy(envelope: Envelope, publicKey: string): boolean {
  return verify(null, signedText(envelope), createPublicKey(publicKey), Buffer.from(envelope.signature, 'base64'))
}
