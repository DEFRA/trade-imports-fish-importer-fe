// CDP upload batch statuses, plus attaching while the document set is being confirmed.
export const UploadStatus = Object.freeze({
  initiated: 'initiated',
  pending: 'pending',
  ready: 'ready',
  lost: 'lost',
  attaching: 'attaching'
})
