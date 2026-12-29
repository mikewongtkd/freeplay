'use strict';

/** A fresh adapter instance belongs to one source/capture, never to a whole listener. */
class Adapter {
  static id = 'abstract';
  static identify(_payload) { return 0; }
  parse(_payload) { throw new Error('Adapter.parse must be implemented'); }
  reset() {}
}

class AdapterRegistry {
  constructor(adapters) { this.adapters = adapters; }
  identify(payload, preferred) {
    const candidates = this.adapters
      .filter(AdapterClass => !preferred || preferred === AdapterClass.id)
      .map(AdapterClass => ({AdapterClass, score: AdapterClass.identify(payload)}))
      .filter(candidate => candidate.score > 0).sort((a, b) => b.score - a.score);
    if (!candidates.length) throw Object.assign(new Error('No adapter recognizes this record'), {code:'unknown_protocol'});
    if (candidates[1]?.score === candidates[0].score) throw Object.assign(new Error('Ambiguous adapter identification; configure adapter explicitly'), {code:'ambiguous_protocol'});
    return new candidates[0].AdapterClass();
  }
}

module.exports = {Adapter, AdapterRegistry};
