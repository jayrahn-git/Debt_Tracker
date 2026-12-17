/* What's new: one entry per recap, newest first. Shown in Settings → What's new.
   highlights = [title, one-line summary]; body = the full breakdown (trusted, written with the release). */
window.WHATS_NEW = [
  {
    id: '2026-12-16',
    date: '2026-12-16',
    versions: 'Version 27',
    intro: 'One card on Home now shows what’s coming in, what’s going out, and what’s left for debt each month.',
    highlights: [
      ['Monthly cash flow on Home', 'Income, expenses and debt auto-pay for this month and the next two'],
    ],
    body: (img) => `
      <section class="card wn-sec">
        <div class="wn-num">1</div>
        <h2>See each month’s cash flow, debt auto-pay included</h2>
        <p>The <b>Income vs. expenses</b> card on Home has been replaced by <b>Income vs. expenses &amp; debt auto-pay</b>. Instead of an average month, it shows a real calendar month. A paycheck or bill that lands five times in a month counts five times.</p>
        <h3>Where to find it</h3>
        <p><span class="wn-where">Home</span>, just below the Est. cash balance and Interest boxes.</p>
        <h3>How to read it</h3>
        <ol class="wn-steps">
          <li><b>Income</b> minus <b>Expenses</b> (from your Inputs) gives <b>Left over for debt</b>.</li>
          <li>Then <b>Debt auto-pay</b> is taken out: the minimum payment of every debt on auto-pay. Debts not on auto-pay show as <b>Other minimums</b>.</li>
          <li>What remains is <b>Left for extra paydowns</b>. If it turns red and says <b>Short this month</b>, that month costs more than comes in.</li>
          <li>The table at the bottom shows this month and the next two. Tap a month to see its breakdown at the top.</li>
        </ol>
        ${img('cashflow.jpg', 'Income vs. expenses and debt auto-pay card with a three-month table', 'Income, expenses, auto-pay, and what’s left')}
        <p>Auto-pay amounts use today’s balances, so they’ll drop a little as you pay your debts down.</p>
      </section>
      <section class="card wn-sec">
        <h2>Worth doing this week</h2>
        <ol class="wn-steps">
          <li>Look for a red month in the table. Plan ahead for it, for example by keeping some of this month’s leftover in the bank.</li>
          <li>Check that every debt you pay automatically has <b>Auto-pay</b> turned on in Settings, so it’s counted here.</li>
        </ol>
        <span class="small">Names, amounts and dates in the picture are sample data.</span>
      </section>`,
  },
  {
    id: '2026-12-08',
    date: '2026-12-08',
    versions: 'Versions 16–26',
    intro: 'A new Invest tab with live prices, smarter promo payoffs, and an app that updates itself.',
    highlights: [
      ['New Invest tab', 'Log buys and sells, and plan what your money could grow to'],
      ['Real prices for your investments', 'Sync market data, then see your value, gains and losses'],
      ['My Performance chart', 'What you put in vs. what it’s worth, over 6 months to all time'],
      ['Promo balances paid 60 days early', 'Includes the regular balance on the same card'],
      ['Try sample data', 'Explore every feature without touching your own numbers'],
      ['Easier to stay up to date', 'Updates load on their own, and Settings shows the version'],
    ],
    body: (img) => `
      <section class="card wn-sec">
        <div class="wn-num">1</div>
        <h2>A new Invest tab</h2>
        <p>There’s a new <b>Invest</b> button at the bottom of the screen, between Payments and Settings. It has two tabs: <b>Your investments</b> for what you’ve actually bought, and <b>Build a plan</b> for what investing each month could grow to.</p>
        ${img('nav.jpg', 'Bottom menu: Home, Inputs, Forecast, Payments, Invest, Settings', 'The Invest button in the bottom menu')}
        <h3>Log a buy or a sell</h3>
        <ol class="wn-steps">
          <li>Go to <span class="wn-where">Invest → Your investments</span>.</li>
          <li>Tap the green <b>+ Buy</b> button, or the red <b>− Sell</b> button.</li>
          <li>Type a ticker like TSLA, or part of a company name. Pick it from the list.</li>
          <li>Enter the date and the amount. You can leave the price per share blank; the app fills it in from that day’s closing price when you sync.</li>
          <li>Tap <b>Record buy</b>. To fix or remove one later, tap it in the list.</li>
        </ol>
        ${img('buy-sheet.jpg', 'Buy screen with a ticker search showing matching companies', 'Search by ticker or company name')}
        <p>The app won’t let you sell more shares than you owned on that date.</p>
      </section>
      <section class="card wn-sec">
        <div class="wn-num">2</div>
        <h2>Real prices for your investments</h2>
        <p>The app can now look up each day’s closing price for the stocks and funds you own. It needs a free key from a market data service. We recommend Twelve Data.</p>
        <h3>Set it up once</h3>
        <ol class="wn-steps">
          <li>Get a free API key at twelvedata.com.</li>
          <li>Go to <span class="wn-where">Settings → Sync</span>, paste it into <b>Market data API key</b>, then tap <b>Test key</b> and <b>Save key</b>.</li>
          <li>Optional: tap <b>Download</b> to get the ticker list used for search.</li>
        </ol>
        ${img('market-key.jpg', 'Market data API key card in Settings', 'The key stays on this device only')}
        <h3>Then sync</h3>
        <p>On <span class="wn-where">Invest → Your investments</span>, tap <b>Sync market data</b>. The boxes at the top switch to what you put in, what it’s worth now, and your gain or loss. Each purchase shows what it’s worth today.</p>
        ${img('investments.jpg', 'Your investments card showing put in, market value and gain', 'Your real value after a sync')}
        <h3>Two new charts</h3>
        <ol class="wn-steps">
          <li><b>Portfolio mix</b> shows how your money is split across what you own.</li>
          <li><b>Holdings · gains &amp; losses</b> shows each one’s shares, average cost, today’s price, and how much it’s up (green) or down (red).</li>
        </ol>
        ${img('mix-holdings.jpg', 'Portfolio mix donut chart and holdings bars with gains and losses', 'Portfolio mix and gains &amp; losses')}
        <p>Only ticker symbols are sent to the price service, never your amounts or debts. Free plans allow about 8 lookups a minute; if you own more than that, the app waits and shows a countdown.</p>
      </section>
      <section class="card wn-sec">
        <div class="wn-num">3</div>
        <h2>My Performance</h2>
        <p>This chart compares two lines. The <b>blue dashed</b> line is how much you’ve put in. The <b>white</b> line is what it was worth each day. The space between them turns <b>green</b> when you’re ahead and <b>red</b> when you’re behind.</p>
        <p><span class="wn-where">Invest → Your investments</span>, below your purchases. Tap <b>6 months</b>, <b>1 year</b>, <b>3 years</b>, <b>5 years</b> or <b>All</b> to change the time range.</p>
        ${img('performance.jpg', 'My Performance chart with invested and value lines and the gap filled in green', 'Invested vs. value over time')}
      </section>
      <section class="card wn-sec">
        <div class="wn-num">4</div>
        <h2>Build a plan</h2>
        <p><span class="wn-where">Invest → Build a plan</span> helps you see what investing each month could become.</p>
        <ol class="wn-steps">
          <li>Enter how much to invest each month, or tap <b>Use</b> to fill in what you typically have left over.</li>
          <li>Pick a growth rate: Conservative (5%), Moderate (8%), Aggressive (11%), or type your own with Custom.</li>
          <li>On <b>Estimated growth</b>, drag the dashed line left or right. The markers show your total and how much you put in, at any month over the next 15 years.</li>
        </ol>
        ${img('plan-chart.jpg', 'Estimated growth chart with the line dragged to year 10 and markers for total and invested', 'Drag the line to see any point in time')}
        <p>Further down, <b>When to consider investing</b> shows the month it could make sense to start investing instead of paying extra on low-rate debt. <b>This month: pay down or invest?</b> compares the two for your highest-rate card.</p>
      </section>
      <section class="card wn-sec">
        <div class="wn-num">5</div>
        <h2>Deferred-interest promos are paid off 60 days early</h2>
        <p>With a deferred-interest promo (like many CareCredit plans), any balance left on the end date means you’re charged all the interest since the start. The suggested paydowns now aim to clear each one <b>60 days before</b> it ends, as a safety buffer. They spread it evenly over the months left, with no big catch-up payments.</p>
        <h3>The regular balance comes first</h3>
        <p>Card companies put extra payments toward the regular balance before the promo. So the regular balance on the same card is added to the promo that ends soonest. Each later promo is paid off on its own schedule.</p>
        <p>The <b>Deferred Interest Deadlines</b> card on <span class="wn-where">Home</span> shows the math. For example: “Vet visit $600 + regular balance $114 = $714 to clear by 11/09”.</p>
        ${img('deferred.jpg', 'Deferred Interest Deadlines card showing a promo plus the regular balance and a monthly amount', 'Each promo, what it needs per month, and whether it’s on track')}
        <p>On <span class="wn-where">Forecast → Suggested paydown</span>, promo deadlines are funded first, then the highest interest rate.</p>
        ${img('paydown.jpg', 'Suggested paydown with a promo deadline payment listed first', 'The promo payment comes first')}
        <p>True 0% promos (like a balance transfer) aren’t rushed. Nothing is charged back when they end, so they’re paid in normal order.</p>
      </section>
      <section class="card wn-sec">
        <div class="wn-num">6</div>
        <h2>Try sample data</h2>
        <p>Want to see every feature in action? <span class="wn-where">Settings → Sync → Try sample data</span> fills the app with made-up debts, bills, investments and two months of history.</p>
        <ol class="wn-steps">
          <li>Your real data is backed up first, and sync is paused, so your other devices keep your real numbers.</li>
          <li>A gold banner reminds you it’s sample data.</li>
          <li>Tap <b>Restore my data</b> on the banner to put everything back.</li>
        </ol>
        ${img('sample.jpg', 'Try sample data card with a Load sample data button', 'Load sample data from Settings → Sync')}
      </section>
      <section class="card wn-sec">
        <div class="wn-num">7</div>
        <h2>Easier to stay up to date</h2>
        <ol class="wn-steps">
          <li>The app checks for updates whenever you open it or switch back to it, and loads them automatically.</li>
          <li><span class="wn-where">Settings</span> shows which version you have, under the Settings title.</li>
          <li>This <b>What’s new</b> tab in Settings lists every update, newest first.</li>
        </ol>
        ${img('version.jpg', 'Settings header with the app version and the What’s new tab', 'The version number and the What’s new tab')}
        <p>Also: the “What’s waiting for you” card is gone from Home. The same growth estimate lives on the Invest tab.</p>
      </section>
      <section class="card wn-sec">
        <h2>Worth doing this week</h2>
        <ol class="wn-steps">
          <li>Get a free Twelve Data key, save it in Settings → Sync, and tap <b>Sync market data</b> on the Invest tab.</li>
          <li>Check the Deferred Interest Deadlines card on Home. Make sure each promo’s balance and end date match your latest statement.</li>
          <li>Log any other investments you own, so the charts show your whole portfolio.</li>
        </ol>
        <span class="small">Names, amounts and dates in these pictures are sample data.</span>
      </section>`,
  },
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
