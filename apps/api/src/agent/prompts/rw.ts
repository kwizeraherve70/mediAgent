import { EMERGENCY_NUMBER, type LocalePack } from './types';

/** Draft: needs review by a native Kinyarwanda speaker. */
export const rw: LocalePack = {
  languageNote:
    'Andika mu Kinyarwanda cyoroshye kandi cy’ikinyabupfura (vugisha umurwayi "mwe"). Write in simple, polite Kinyarwanda. Keep doctor and department names exactly as the tools give them.',
  texts: {
    emergency: `Ibi bishobora kuba ari ibyihutirwa. Hamagara ${EMERGENCY_NUMBER} ubu cyangwa mujye ahakirirwa indembe hafi yanyu. Namenyesheje abakozi bacu bakira abarwayi.`,
    medicalRefusal:
      'Ntabwo nshobora gutanga inama z’ubuvuzi, nk’imiti, ingano yayo cyangwa uko mwakwivura. Nshobora kubafasha gufata gahunda yo kubonana na muganga.',
    fallback:
      'Mutwihanganire, habaye ikibazo. Mwongere mugerageze mu kanya, cyangwa musabe kuvugana n’umukozi.',
    holdNotBooked: 'Igihe mwahisemo kibafatiwe iminota mike ariko ntikiremezwa. Mbyemeze ubu?',
    actionDoneFallback:
      'Byakozwe — ibisobanuro biri hasi. Mutwihanganire, sinashoboye kurangiza igisubizo; mwongere mwandike niba hari ikindi mukeneye.',
  },
  voice: {
    greeting:
      'Muraho, uyu ni umufasha wa {hospital} ushinzwe gahunda. Nabafasha gufata, kwimura cyangwa guhagarika gahunda. Mbafashe iki?',
    transferring: 'Ndabahuza n’abakira abarwayi ubu. Mwihangane mugume ku murongo.',
    callback: 'Umwakira-bashyitsi azabahamagara kuri iyi nimero vuba bishoboka.',
    goodbye: 'Murakoze guhamagara. Murabeho.',
    privacy:
      'Iki kiganiro kiyoborwa n’umufasha ukoresha ikoranabuhanga, kandi ibyo muvuga birabikwa kugira ngo hacungwe gahunda zanyu. Mukomeje, muba mwemeye politiki yacu yo kubungabunga amakuru bwite iri ku rubuga rwacu.',
  },
  messaging: {
    textOnly: 'Mbabarira, nshobora gusoma ubutumwa bwanditse gusa. Andika icyo ukeneye.',
    unavailable:
      'Murakoze ku butumwa bwanyu. Umufasha ntaboneka ubu; umwakira-bashyitsi azabasubiza hano vuba bishoboka.',
    freeTimes: 'Amasaha ari ku murongo:',
    staffJoined: 'Umwakira-bashyitsi yinjiye muri iki kiganiro.',
    staffLeft: 'Umufasha arongera kubasubiza. Andika hano niba hari ikindi ukeneye.',
    closed:
      'Iki kiganiro cyafunzwe. Mushobora kongera kwandika igihe icyo ari cyo cyose mugatangira ikindi.',
    privacyNotice:
      'Muri kuvugana n’umufasha w’ikoranabuhanga ushinzwe gahunda. Ubutumwa bwanyu burabikwa kugira ngo hacungwe gahunda zanyu. Mukomeje, muba mwemeye politiki yacu yo kubungabunga amakuru bwite: {url}',
  },
};
