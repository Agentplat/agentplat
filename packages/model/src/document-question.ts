const documentReference = /\b(?:adjunt\w*|archivos?|documentos?|ficheros?|md|markdown|pdf|csv|json|attachment|attached|documents?|files?)\b/u;
const spanishQuestion = /^(?:de que|que|cual(?:es)?|quien(?:es)?|cuando|cuanto\w*|como|donde|por que|para que|es |son |tiene |hay |(?:me |nos )?podes|puedes|contiene |dice |menciona |habla )\b/u;
const englishQuestion = /^(?:what|why|which|who|when|where|how|can you|could you|does|is|are|do)\b/u;
const readingRequest = /^(?:por favor[, ]+|please[, ]+)?(?:me |nos )?(?:resum\w*|explic\w*|analiz\w*|revis\w*|lee|leeme|describ\w*|contame|dime|decime|mostrame|traduc\w*|summari[sz]e|explain|analyse|analyze|review|read|describe|translate|tell me)\b/u;
const implicitReading = /^(?:(?:me |nos )?(?:podes |puedes )?)?(?:de que se trata|que (?:dice|contiene|menciona|encontras|ves)|como lo resum\w*|lo podes resumir|what (?:does it (?:say|contain)|is it about)|(?:can you )?summari[sz]e it)\b/u;

/** Recognize explicit requests to read a document without sending its content to a classifier. */
export function isDocumentQuestion(message: string, { hasAttachment = false } = {}): boolean {
  const text = message.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
  const body = text.replace(/^[¿¡]\s*/u, '');
  if (hasAttachment && implicitReading.test(body)) return true;
  const request = text.startsWith('¿') && text.includes('?') ||
    spanishQuestion.test(body) || englishQuestion.test(body) || readingRequest.test(body);
  return request && documentReference.test(body);
}
