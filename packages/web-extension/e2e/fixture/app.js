import { PayButton } from './PayButton.js';

function fiberFor(element, type, owner, debugStack) {
  element.__reactFiber$e2e = {
    type,
    _debugStack: debugStack,
    _debugOwner: { type: owner, _debugStack: null, return: null },
    return: { type: owner, _debugStack: null, return: null },
  };
}

document.getElementById('root').append(PayButton(fiberFor));
