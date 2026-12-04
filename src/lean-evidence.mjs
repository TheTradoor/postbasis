const $ = id => document.getElementById(id);
const explanations = {
  0: 'Accepted under the supplied verification premises.', 1: 'The policy state is outside its canonical bounds.',
  2: 'The authorization belongs to another domain.', 3: 'The configuration version is stale or incorrect.',
  4: 'The action nonce does not match the current state.', 5: 'The authorization is outside its validity window.',
  6: 'Signature verification with the required current role failed.', 7: 'The replacement key commitment or independence check failed.',
  8: 'Pending recovery freezes this operation.', 9: 'There is no pending recovery request.',
  10: 'The recovery deadline has not been reached.', 11: 'A counter or recovery deadline would overflow.',
  12: 'The amount is zero or exceeds the spendable balance.', 13: 'The replacement possession proof failed.',
  14: 'The operation or its fields are invalid.',
};
const operations = ['Unknown', 'Transfer', 'Rotate operator', 'Begin recovery', 'Cancel recovery', 'Rotate recovery key', 'Complete recovery'];
try {
  const responses = await Promise.all(['/evidence/lean-cases.json', '/evidence/lean-svm.json'].map(url => fetch(url)));
  if (responses.some(r => !r.ok)) throw Error('The saved evidence could not be loaded.');
  const [fixture, runtime] = await Promise.all(responses.map(r => r.json()));
  const cases = fixture.cases, results = new Map(runtime.tests.map(t => [t.name, t]));
  function show() {
    const c = cases[Number($('lean-case').value)];
    if (!c) return;
    const result = results.get(c.label);
    if (!result?.passed || result.output?.join(' ') !== c.expected.join(' ')) throw Error('Evidence mismatch');
    const output = result.output, accepted = output[0] === '0';
    $('lean-origin').textContent = c.origin;
    $('lean-verdict').textContent = accepted ? 'ACCEPTED' : `REJECTED / ${c.expected[0]}`;
    $('lean-verdict').className = accepted ? 'accepted' : 'rejected';
    $('lean-name').textContent = c.label.replaceAll('/', ' / ').replaceAll('-', ' ');
    $('lean-reason').textContent = explanations[Number(c.expected[0])] ?? 'Inspect the result code.';
    $('lean-cost').textContent = `${result.computeUnits} CU / LOCAL DIAGNOSTIC`;
    $('lean-state').replaceChildren(...['Nonce', 'Configuration', 'Spendable lamports', 'Delay in slots', 'Pending recovery', 'Ready slot'].map((name, i) => {
      const row = document.createElement('tr');
      for (const [j, value] of [name, c.input[i], output[i + 2]].entries()) {
        const cell = document.createElement(j ? 'td' : 'th');
        cell.textContent = value; if (!j) cell.scope = 'row';
        if (j === 2 && value !== c.input[i]) cell.className = 'changed';
        row.append(cell);
      }
      return row;
    }));
    $('lean-action').replaceChildren();
    ['Operation', 'Nonce', 'Configuration', 'Supplied slot', 'Expiry', 'Amount'].forEach((name, i) => {
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = name; dd.textContent = i ? c.input[i + 6] : operations[Number(c.input[6])] ?? `Unknown (${c.input[6]})`;
      $('lean-action').append(dt, dd);
    });
    $('lean-facts').replaceChildren(...['Domain', 'Signature', 'Fields', 'Key', 'Possession', 'Destination'].map((name, i) => {
      const span = document.createElement('span');
      const op = Number(c.input[6]);
      const used = op !== 6 && (i < 3 || (i === 5 ? op === 1 : [2, 3, 5].includes(op)));
      span.textContent = `${name}: ${used ? (c.input[i + 12] === '1' ? 'true' : 'false') : 'not required'}`; return span;
    }));
  }
  function filter() {
    const decision = $('lean-filter').value;
    $('lean-case').replaceChildren(...cases.flatMap((c, i) => {
      if (decision !== 'all' && (c.expected[0] === '0') !== (decision === 'accepted')) return [];
      const option = document.createElement('option'); option.value = String(i); option.textContent = c.label; return [option];
    }));
    show();
  }
  $('lean-filter').addEventListener('change', filter);
  $('lean-case').addEventListener('change', show);
  filter();
} catch (error) {
  $('lean-origin').textContent = 'RECORD UNAVAILABLE';
  $('lean-name').textContent = 'The evidence could not be loaded.';
  $('lean-reason').textContent = 'Reload the page or use the machine-readable links below.';
  $('lean-filter').disabled = true; $('lean-case').disabled = true;
}
