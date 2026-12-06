import { scoreGameAutomatically, scoreGameWithEditedChoices } from "./scorer.mjs";

self.onmessage = ({ data: { deck, hand, afterlife, editedChoices = null } }) => {
  try {
    const result = editedChoices === null ? scoreGameAutomatically(deck, { hand, afterlife }) :
      scoreGameWithEditedChoices(deck, { hand, afterlife, choices: editedChoices });
    self.postMessage({ result });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
