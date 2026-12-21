export interface SampleRequest {
  id: `R${number}`
  label: string
  request: string
}

/** Verbatim Round 1 requests shared by the sample selector and golden audit. */
export const SAMPLE_REQUESTS: readonly SampleRequest[] = [
  { id: 'R1', label: 'R1 - Original request', request: 'Build a modern website quickly' },
  { id: 'R2', label: 'R2 - Original request', request: "Need a 5-page portfolio site for my photography on WordPress by 30 Jan. I'll send the photos." },
  { id: 'R3', label: 'R3 - Original request', request: 'Make me an app like Zomato but simple' },
  { id: 'R4', label: 'R4 - Original request', request: 'Can you redo our logo? Make the brand pop. Budget is flexible.' },
  { id: 'R5', label: 'R5 - Original request', request: 'We need an online store for our candles, payments via Razorpay, live before Diwali.' },
  { id: 'R6', label: 'R6 - Original request', request: "Fix my website, it's slow and looks old." },
  { id: 'R7', label: 'R7 - Original request', request: 'Landing page for our event on 12 March with a registration form, ASAP.' },
  { id: 'R8', label: 'R8 - Original request', request: 'Build a dashboard for our sales data, simple and clean.' },
]
