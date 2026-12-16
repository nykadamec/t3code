export const handlers = {
  summarize: (context) => ({
    kind: "markdown",
    markdown: `# Standup za ${context.settings.get("days")} dní

- Seznam nedokončených úkolů doplníš z vlastních dat.
- Kód nemá síť ani soubory; dostane jen nastavení, logování a kontext vlákna.
`,
  }),
};
