function getPortalContainer(id: string): HTMLElement {
  const container = document.getElementById(id) ?? document.createElement('div');
  container.id = id;
  if (!container.isConnected) document.body.append(container);
  return container;
}

const briefContainer = getPortalContainer('phase-nine-root');
const workspaceContainer = getPortalContainer('phase-ten-root');

function mountActivePortal(): void {
  const isBriefRoute = ['brief', 'handoff'].includes(location.hash.slice(1));
  const container = isBriefRoute ? briefContainer : workspaceContainer;
  const mountedFlag = 'mounted';
  if (container.dataset[mountedFlag] === 'true') return;

  container.dataset[mountedFlag] = 'true';
  const mount = isBriefRoute
    ? import('./PhaseNinePortal').then(({ mountPhaseNinePortal }) => mountPhaseNinePortal)
    : import('./PhaseTenPortal').then(({ mountPhaseTenPortal }) => mountPhaseTenPortal);
  void mount.then((mountPortal) => mountPortal(container)).catch(() => {
    delete container.dataset[mountedFlag];
    console.error('Could not load the requested ScopeTwin workspace module.');
  });
}

window.addEventListener('hashchange', mountActivePortal);
mountActivePortal();
