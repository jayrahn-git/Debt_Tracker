/* What's new: one entry per recap, newest first. Shown in Settings → What's new.
   highlights = [title, one-line summary]; body = the full breakdown (trusted, written with the release). */
window.WHATS_NEW = [
  {
    id: '2026-12-07',
    date: '2026-12-07',
    versions: 'Versions 14–15',
    intro: 'Five changes that make the forecast more realistic and help you dodge surprise interest.',
    highlights: [
      ['Balance snapshots on the Forecast tab', 'See every saved balance without leaving the page'],
      ['Sort your debts in Settings', 'By name, interest rate or amount left'],
      ['Everything you add now counts', 'No more Forecast on/off switch'],
      ['0% promo balances', 'Get CareCredit and balance transfers paid in time'],
      ['“Last in line” debts', 'Choose a debt to pay off last'],
    ],
    body: (img) => `
      <section class="card wn-sec">
        <div class="wn-num">1</div>
        <h2>Your balance snapshots are right on the Forecast tab</h2>
        <p>Each time you tap <b>Update forecast</b>, the app saves that day’s bank balance as a “snapshot”. You used to open a separate screen to see them. Now they’re listed in full, right under the Cash forecast.</p>
        <h3>Where to find it</h3>
        <p><span class="wn-where">Forecast → Forecast tab</span>, then scroll down past the Cash forecast.</p>
        <ol class="wn-steps">
          <li>The first card tells you how many snapshots came in at or above what the app expected.</li>
          <li>Below it is every snapshot, newest first. Green means you had more than expected; red means less.</li>
          <li>Tap the pencil to fix one, or the trash can to remove it.</li>
        </ol>
        ${img('snapshots.jpg', 'Forecast tab showing the on par or better card above a list of balance snapshots', 'The summary, then every snapshot')}
      </section>
      <section class="card wn-sec">
        <div class="wn-num">2</div>
        <h2>Sort your debts in Settings</h2>
        <p>The Sort buttons from the Debts card on Home are now on the <b>Your debts</b> list in Settings too.</p>
        <h3>Where to find it</h3>
        <p><span class="wn-where">Settings → Debts tab</span></p>
        <ol class="wn-steps">
          <li><b>Name</b> lists them A to Z (this is the default).</li>
          <li><b>APR %</b> puts the highest interest rate on top.</li>
          <li><b>Amount left</b> puts the biggest balance on top.</li>
        </ol>
        <p>Settings remembers its own choice, so sorting here won’t change the order on Home.</p>
        ${img('sort.jpg', 'Your debts sorted by APR with Name, APR % and Amount left buttons', 'Sorted by highest interest rate')}
      </section>
      <section class="card wn-sec">
        <div class="wn-num">3</div>
        <h2>Everything you add now counts in the forecast</h2>
        <p>Each bill or paycheck used to have a <b>Forecast</b> on/off switch, and anything switched off was left out of the cash forecast. The switch is gone. Every item you add on <span class="wn-where">Inputs</span> now counts, on the day it’s due.</p>
        <p>Items that were switched off before, like groceries, gas, insurance and subscriptions, were turned on for you automatically.</p>
        <div class="wn-note"><b>Heads up:</b> because those everyday costs now count, “Available to pay down” and the debt-free date may look less rosy than before. That’s the forecast getting more honest, not you doing anything wrong.</div>
        ${img('addnew.jpg', 'Add new item form with no Forecast switch', 'Adding an item: no switch to remember')}
      </section>
      <section class="card wn-sec">
        <div class="wn-num">4</div>
        <h2>0% promo balances: get them paid off in time</h2>
        <p>Some cards let you pay 0% interest for a while. The app now knows about these and plans your payments around the end dates. There are two kinds:</p>
        <div class="wn-kinds">
          <div><strong>Deferred interest</strong>Like CareCredit. If <em>any</em> of the promo balance is left on the end date, you’re charged all the interest since the promo started.<small>This is the one to watch.</small></div>
          <div><strong>True 0%</strong>Like a balance transfer. When the promo ends, interest simply starts from that day. No surprise back-charge.<small>Less urgent, but good to know the date.</small></div>
        </div>
        <h3>How to add one</h3>
        <ol class="wn-steps">
          <li>Go to <span class="wn-where">Settings</span> and tap the card (for example, Care Credit).</li>
          <li>Under <b>0% promo balances</b>, tap <b>+ Add a promo balance</b>.</li>
          <li>From your statement, enter when the promo started, when it ends, and how much is still on it.</li>
          <li>Pick <b>Deferred</b> or <b>True 0%</b>, then tap <b>Save changes</b>.</li>
        </ol>
        <p>For a true 0% card, put the rate it will charge <em>after</em> the promo in the card’s APR box.</p>
        ${img('promo-edit.jpg', 'Edit debt 0% promo balances section', 'Adding promos to a card')}
        <h3>What the app does with it</h3>
        <ol class="wn-steps">
          <li><b>Home</b> shows a new “0% promo deadlines” card: what’s left, the end date, how much a month it needs, and whether you’re <b class="good">on track</b> or <b class="bad">at risk</b>.</li>
          <li>The <b>suggested paydown</b> pays deferred-interest promos first, aiming to clear each one a month before it ends. You’ll see a gold “Promo deadline” tag on that line.</li>
        </ol>
        ${img('promos-home.jpg', 'Home 0% promo deadlines card', 'The new card on Home')}
        <div class="wn-note"><b>Tip:</b> if one card has more than one promo, call the card company and ask them to put extra payments toward the promo that ends soonest. Otherwise they may apply it somewhere else.</div>
        <span class="small">The promo amounts and dates in these pictures are examples.</span>
      </section>
      <section class="card wn-sec">
        <div class="wn-num">5</div>
        <h2>Choose a debt to pay off last</h2>
        <p>Normally, extra money goes to the highest interest rate first. If there’s a debt you’d rather leave for later, mark it <b>Last in line</b>. For example, mark Navy Credit Union so BOFA gets paid down before it.</p>
        <h3>How to turn it on</h3>
        <ol class="wn-steps">
          <li>Go to <span class="wn-where">Settings</span> and tap the debt.</li>
          <li>Turn on the <b>Last in line</b> switch, then tap <b>Save changes</b>.</li>
        </ol>
        ${img('last-toggle.jpg', 'Last in line switch turned on', 'The switch on the debt’s edit screen')}
        <h3>What changes</h3>
        <ol class="wn-steps">
          <li>Extra payments skip that debt until your other debts are paid off. It still gets its minimum payment every month.</li>
          <li>If you mark more than one, they’re paid highest interest rate first.</li>
          <li>Promo deadlines still come first, so this never costs you surprise interest.</li>
        </ol>
        ${img('paydown.jpg', 'Suggested paydown with a promo deadline first and last in line noted', 'The suggested paydown, with a promo deadline first')}
      </section>
      <section class="card wn-sec">
        <h2>Worth doing this week</h2>
        <ol class="wn-steps">
          <li>Add your CareCredit promo balances and end dates from your latest statement.</li>
          <li>Set BOFA as a <b>True 0%</b> promo, with the rate that starts in January.</li>
          <li>Update your bank balance on the Forecast tab with today’s date, so the forecast starts from today.</li>
        </ol>
      </section>`,
  },
];
