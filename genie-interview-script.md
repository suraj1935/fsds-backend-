# FSDS Genie voice script

One line per audio file. Record each line on its own, name the file as shown in the audio\_file column of the CSV (the line id plus .mp3).

Lines marked scenario are new and not in the site yet. The others are already used by the site.



## Genie conversation (no names inside)

* **G01** Namaste, and a very warm welcome to FSDS careers. May I have the pleasure of knowing your good name?
* **G02** A pleasure, indeed. By what name would you like me to address you? I shall use it through our conversation.
* **G03** Splendid. Which opening would you care to be considered for? Kindly choose one below.
* **G04** An excellent choice. I shall put a few brief questions to you. It takes barely two minutes, and you are free to set any of them aside.
* **G05** Very well, let us begin.
* **G06** Thank you. Now, to the craft of this role.
* **G07** Wonderful. Kindly tell me of work you have truly accomplished.
* **G08** We are nearly there. One last question.
* **G09** I would be grateful if you could paint that picture a little more fully.
* **G10** My sincere thanks. That helps us understand your profile well. Kindly complete the form, attach your resume and press Submit.
* **G11** My apologies, the server did not respond just now. You may still send your application.
* **G12** Wonderful. We shall keep this address close for any updates.
* **G13** Your contact number is noted. It will make a courteous introductory call easy.
* **G14** Thank you. We have received your resume.
* **G15** My heartfelt thanks. Your application is with us, and we shall be in touch should there be a fit.
* **G16** Voice is on. I shall now read my words aloud.
* **G17** This is my voice. Shall I continue in it?
* **G18** Namaste, and welcome. I shall be delighted to guide you through your application, one step at a time.
* **G19** Pray, read the role description once more, and ensure your resume names the skills you have genuinely practised. Leave out those you have not.
* **G20** Keep it to two pages. Lead with your latest work, and name the tools you used, not merely your titles.
* **G21** Every profile is read by our team. Should it suit a role, we shall write to you. If not yet, we keep your details for the next opening.
* **G22** Noted. In the last box, do mention one project you are proud of.
* **G23** A fine choice. Do ensure your resume shows the skills this role asks for.
* **G24** Thank you. A few personal lines help us remember your profile.
- **G25** (follow-up) Which parts of that did you build or decide yourself, and which parts did teammates handle?

## Questions for every role

* **C01** Could you tell me about your background: your current role, what you mainly do there, and how many years of experience you have that are relevant to this role?
* **C02** Think of one significant project you worked on recently. What was the problem, and what exactly did you personally build, develop or manage?
* **C03** Last one: what is your notice period and how soon could you join? Do you prefer onsite, hybrid or remote work?
- **PROBE-T** (follow-up) If you have not used one of these tools, which one, and what is the closest thing you have done?

## Salesforce Architect

* **SFAR-T** (technical) Describe a Salesforce architecture you designed or implemented. Which clouds, which integrations, and what decisions did you make yourself?
* **SFAR-P1** (follow-up) Which integration pattern did you choose, and how did you handle API failures and data synchronisation?
* **SFAR-P2** (follow-up) What was the approximate data volume, and how did you handle governor limits and performance?
* **SFAR-P3** (follow-up) How did you set up security: roles, sharing rules and field-level security?
* **SFAR-S1** (scenario) A client's nightly integration with their ERP fails halfway and leaves records out of step. How would you find the cause, and how would you redesign it so that it recovers on its own?
* **SFAR-S2** (scenario) A client with three million accounts says list views and reports have become slow. Where would you begin, and what would you change?
* **SFAR-S3** (scenario) Two business units must share one Salesforce org, yet neither may see the other's records. How would you design the access model?
* **SFAR-S4** (scenario) You lead two junior developers, and one keeps missing review comments. How would you handle it?

## SailPoint Developer

* **SAIL-T** (technical) Which SailPoint products have you worked with, IdentityIQ or Identity Security Cloud, and describe an implementation or enhancement you contributed to.
* **SAIL-P1** (follow-up) What was your exact responsibility during application onboarding, and which connectors did you use?
* **SAIL-P2** (follow-up) Did you write custom rules or workflows yourself, or modify an existing implementation?
* **SAIL-P3** (follow-up) How did you troubleshoot a provisioning or aggregation failure, and what was the scale of the environment?
* **SAIL-S1** (scenario) A new HR application must be onboarded within two weeks, and its data arrives as a daily flat file. How would you plan the onboarding?
* **SAIL-S2** (scenario) An aggregation that once took twenty minutes now runs for hours. How would you investigate?
* **SAIL-S3** (scenario) A manager reports that a leaver still has access to a finance system after the last working day. What would you check, and how would you prevent a repeat?

## Data Scientist

* **DATA-T** (technical) Tell me about a machine learning or forecasting project you built with Python and SQL. What was the problem and which models did you try?
* **DATA-P1** (follow-up) Which algorithms did you compare, which metrics did you use, and how did you decide on the final model?
* **DATA-P2** (follow-up) How did you handle class imbalance or seasonality, and how did you check results on unseen data?
* **DATA-P3** (follow-up) Did you personally train and tune the model, or mainly prepare data and reports? How was it deployed or monitored?
* **DATA-S1** (scenario) A retailer's demand forecast is accurate on average, yet badly wrong in festival weeks. How would you diagnose it and improve it?
* **DATA-S2** (scenario) A fraud model flags only one transaction in a thousand, and the business says it misses real cases. How would you handle the imbalance and choose a threshold?
* **DATA-S3** (scenario) Your model scored ninety two percent in testing, but after release the business sees no benefit. What could be wrong, and how would you find out?

## Salesforce Vlocity Developer

* **VLOC-T** (technical) Which OmniStudio components have you built: DataRaptors, Integration Procedures, OmniScripts or FlexCards? Describe one you developed yourself.
* **VLOC-P1** (follow-up) What was the business requirement behind it, and did you develop it independently?
* **VLOC-P2** (follow-up) How did you handle complex conditional logic, and which DataRaptor types did you use?
* **VLOC-P3** (follow-up) What performance issues did you run into, and how did you fix them?
* **VLOC-S1** (scenario) An OmniScript that calls three services takes too long to load for the customer. How would you find the delay and fix it?
* **VLOC-S2** (scenario) A DataRaptor returns blank fields for some records only. How would you debug it?
* **VLOC-S3** (scenario) The business wants one guided flow for different customer types, each with different steps. How would you structure it so that it stays easy to maintain?
* **VLOC-S4** (scenario) You are asked to review a junior developer's Integration Procedure before release. What would you look for?

## Lead Salesforce Developer with Pardot

* **PARD-T** (technical) Which Salesforce clouds have you developed on, and how have you worked with Pardot, also called Account Engagement? Give one example you built.
* **PARD-P1** (follow-up) What was the business use case for your Apex or Lightning Web Component work, and how did you handle governor limits?
* **PARD-P2** (follow-up) How did you configure prospect-to-lead synchronisation, automation rules or engagement programs?
* **PARD-P3** (follow-up) What was your role in the overall solution, and did you lead the technical delivery?
* **PARD-S1** (scenario) Leads from a Pardot form create duplicates in Salesforce. How would you find the cause and stop it?
* **PARD-S2** (scenario) A trigger you wrote fails during bulk loads with a governor limit error. How would you fix it?
* **PARD-S3** (scenario) Sales say they receive leads too early, before the leads are ready. How would you adjust scoring and the handoff?
* **PARD-S4** (scenario) You lead a small team and a release is due on Friday, but testing finds a serious defect on Thursday. What do you do?

## Salesforce Marketing Cloud Lead

* **MARK-T** (technical) Describe an end-to-end customer journey you personally built in Marketing Cloud, using Journey Builder, Automation Studio, AMPscript or Personalization.
* **MARK-P1** (follow-up) How did you configure the entry source and the decision splits, and where did you use AMPscript?
* **MARK-P2** (follow-up) What personalization use case did you implement, and what was your part in the architecture?
* **MARK-P3** (follow-up) How did you measure and improve the journey's performance, and did you lead a team?
* **MARK-S1** (scenario) A journey sent a promotional email to customers who had already unsubscribed. How would you investigate, and how would you prevent it?
* **MARK-S2** (scenario) A personalised banner shows the wrong content to returning visitors. How would you trace the cause?
* **MARK-S3** (scenario) Your daily automation fails at the data extension import step at three in the morning. What would you set up so that the team is told and can recover quickly?
* **MARK-S4** (scenario) You lead the team, and a campaign needs to go live tomorrow, but the audience data looks wrong. What do you decide?

## Any other role

* **GENE-T** (technical) What kind of work do you do best? Tell me about the main tools or technologies you use and one thing you built with them.
* **GENE-P1** (follow-up) Which specific parts did you personally build or configure, and how did you decide on the approach?
* **GENE-P2** (follow-up) What was the hardest problem you hit, and how did you solve it?
* **GENE-S1** (scenario) A deadline moves forward at short notice. What do you do first?
* **GENE-S2** (scenario) A colleague's unfinished work is blocking yours, and they are unavailable. How do you proceed?
* **GENE-S3** (scenario) You find a mistake in work that has already been delivered to a client. What do you do?

## Profile flow (GENIE_FLOW=profile)

Only G-1 and G-2 are recorded clips. Lines marked live-only are spoken by the local voice service (or shown as text). Lines ending in -N are used when no name was given; -G lines are for General profile.

- **G-1** Hello, and welcome to FSDS Careers. May I know your name, please?
- **G-2** Thank you. What would you like me to call you?
- **G-3** (live-only) Nice to meet you, {name}. That's a lovely name.
- **G-3R** (live-only) Which role are you applying for, {name}? You can pick one from the list below.
- **G-3R-confirm** (live-only) {name}, I can see you are looking at the {role} role. Is that the one you are applying for?
- **G-4** (live-only) Hey {name}, may I know how many years of experience you have in total?
- **G-5** (live-only) And {name}, how many of those years are in the {role} role?
- **G-5-G** (live-only) And {name}, how many of those years are in the kind of role you are looking for?
- **G-6** (live-only) {name}, may I know your current CTC, in lakhs per annum? It is used only for this application.
- **G-7** (live-only) And what CTC are you expecting, {name}?
- **G-8** (live-only) Thank you, {name}. Could you please fill in this short form and upload your resume? I'll check it against the role.
- **G-9** (live-only) Give me a moment, {name}, while I check your resume against this role.
- **END-LOW** (live-only) Hi {name}, your resume doesn't look like a strong fit for the {role} role yet. Could you update it to match the job and upload it again? You are welcome to apply again whenever you like. Either way, I'll pass your resume to our team, and they will get back to you if you suit this role or any other opening.
- **END-LOW-G** (live-only) Hi {name}, your resume doesn't look like a strong fit for our current openings yet. Could you update it to match the kind of job you want and upload it again? You are welcome to apply again whenever you like. Either way, I'll pass your resume to our team, and they will get back to you if you suit any opening.
- **END-GOOD** (live-only) Thanks, {name}. Your resume looks good for this role. Our team will review it, and if you're a good fit, they will get in touch with you.
- **END-EXCELLENT** (live-only) Congratulations, {name}! Your resume is a strong match, and it will be placed at the top of our list. Our team will review it and get back to you.
- **END-LIMIT** (live-only) Thank you, {name}. Our team already has your resume, and they will get back to you.
- **END-NONE** (live-only) Thanks, {name}. Our team has your details and will review them.
- **R-NUM** (live-only) Sorry, I didn't catch a number. Could you tell me the number of years?
- **R-ROLE** (live-only) That is more than your total experience. How many of those years are in this role?
- **R-CTC** (live-only) Sorry, I didn't catch the amount. Could you tell me in lakhs per annum, or say prefer not to say?
- **G-3-N** (live-only) Hey there, nice to meet you.
- **G-3R-N** (live-only) Which role are you applying for? You can pick one from the list below.
- **G-3R-confirm-N** (live-only) I can see you are looking at the {role} role. Is that the one you are applying for?
- **G-4-N** (live-only) May I know how many years of experience you have in total?
- **G-5-N** (live-only) And how many of those years are in the {role} role?
- **G-5-G-N** (live-only) And how many of those years are in the kind of role you are looking for?
- **G-6-N** (live-only) May I know your current CTC, in lakhs per annum? It is used only for this application.
- **G-7-N** (live-only) And what CTC are you expecting?
- **G-8-N** (live-only) Thank you. Could you please fill in this short form and upload your resume? I'll check it against the role.
- **G-9-N** (live-only) Give me a moment while I check your resume against this role.
- **END-LOW-N** (live-only) Hey there, your resume doesn't look like a strong fit for the {role} role yet. Could you update it to match the job and upload it again? You are welcome to apply again whenever you like. Either way, I'll pass your resume to our team, and they will get back to you if you suit this role or any other opening.
- **END-LOW-G-N** (live-only) Hey there, your resume doesn't look like a strong fit for our current openings yet. Could you update it to match the kind of job you want and upload it again? You are welcome to apply again whenever you like. Either way, I'll pass your resume to our team, and they will get back to you if you suit any opening.
- **END-GOOD-N** (live-only) Thanks. Your resume looks good for this role. Our team will review it, and if you're a good fit, they will get in touch with you.
- **END-EXCELLENT-N** (live-only) Congratulations! Your resume is a strong match, and it will be placed at the top of our list. Our team will review it and get back to you.
- **END-LIMIT-N** (live-only) Thank you. Our team already has your resume, and they will get back to you.
- **END-NONE-N** (live-only) Thanks. Our team has your details and will review them.

## Experiment page /careers/exp (recorded)

- **EXP-1** Hello, and welcome to FSDS Careers. This is a voice enabled page. Would you like to continue with voice chatting?
- **EXP-2** Wonderful, I can hear you now. May I know your name, please?
- **EXP-3** No problem, we can type instead. May I know your name, please?
- **EXP-4** I couldn't reach your microphone, so let's type instead. May I know your name, please?
