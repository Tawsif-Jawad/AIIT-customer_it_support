# Owner manual checks

1. Open the [AIIT portal](http://127.0.0.1:3120/app) and [SOCC](http://127.0.0.1:7070). These addresses still run the baseline. Use the [disposable UX preview](http://127.0.0.1:14173/app) to try the new application code. The preview has fictional development sign-in and separate data. On the sign-in page choose a test account. The [language switch on its public page](http://127.0.0.1:14173/) uses the same preference as the portal.
2. Use the existing fictional sign-in accounts. Ask an employee and customer to report a problem, track its status and find the help guide without being coached.
3. Ask IT Support to open details, assign a request and escalate an eligible issue. Ask the CTO to explain what the approval would authorize. Check which screens and records a customer can see.
4. Switch to বাংলা, reload, and open a help guide. Ask a Bangla-speaking colleague to read a new request notice and the help text. Record confusing wording.
5. Repeat key steps with a keyboard and on a phone. Record the role, language, screen size, expected result and actual result.
6. Demonstrate new synthetic repairs only on a disposable instance. Keep automatic fault generation off. Until the live bridge has been restarted under a reviewed candidate, use the default environment for non-repair walkthroughs.

For status, run `sh bridge/socc-aiit-ctl.sh status` from SOCC. The reset and prepare-manual commands can replace fixture state, so use only after the owner has preserved anything they need.
