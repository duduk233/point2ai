// Stands in for a React 19 component: the dev JSX runtime stores an Error created at the JSX
// call site on every fiber, and that stack is all the browser knows about the source.
// The comment above also makes sure that source lines differ from bundled lines.

export function PayButton(fiberFor) {
  const button = document.createElement('button');
  button.id = 'react-pay';
  button.textContent = 'Pay now';
  fiberFor(button, 'button', PayButton, new Error('react-stack-top-frame'));
  return button;
}
