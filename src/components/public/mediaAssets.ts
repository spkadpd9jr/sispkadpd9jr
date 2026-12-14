import heroRailwayOperations from '../../assets/images/hero_railway_operations_1797170016676.jpg';
import heroKaiWorkers from '../../assets/images/hero_kai_workers_1797170017947.jpg';
import pillarGovernanceForum from '../../assets/images/pillar_governance_forum_1797170016588.jpg';
import pillarRailInfrastructure from '../../assets/images/pillar_rail_infrastructure_1797170018832.jpg';
import pillarStationHeritage from '../../assets/images/pillar_station_heritage_1797170019011.jpg';
import pillarTeamBriefing from '../../assets/images/pillar_team_briefing_1797170017317.jpg';

export const PUBLIC_MEDIA = {
  heroRailway: heroRailwayOperations,
  heroWorkers: heroKaiWorkers,
  governanceForum: pillarGovernanceForum,
  railInfrastructure: pillarRailInfrastructure,
  stationHeritage: pillarStationHeritage,
  teamBriefing: pillarTeamBriefing,
} as const;

export interface DpcCardMeta {
  key: string;
  name: string;
  regionLabel: string;
  image: string;
  imageAlt: string;
}

export const DPC_SHOWCASE_LIST: DpcCardMeta[] = [
  {
    key: 'jember',
    name: 'DPC Jember',
    regionLabel: 'Wilayah Pusat Daop 9',
    image: pillarStationHeritage,
    imageAlt: 'Arsitektur stasiun bersejarah di wilayah kerja DPC Jember',
  },
  {
    key: 'probolinggo',
    name: 'DPC Probolinggo',
    regionLabel: 'Koridor Utara Daop 9',
    image: heroRailwayOperations,
    imageAlt: 'Rangkaian kereta penumpang melintas di koridor wilayah DPC Probolinggo',
  },
  {
    key: 'pasuruan',
    name: 'DPC Pasuruan',
    regionLabel: 'Gerbang Barat Daop 9',
    image: pillarRailInfrastructure,
    imageAlt: 'Jembatan dan jalur rel modern pada koridor wilayah DPC Pasuruan',
  },
  {
    key: 'kalisat',
    name: 'DPC Kalisat',
    regionLabel: 'Simpul Percabangan Timur',
    image: heroKaiWorkers,
    imageAlt: 'Koordinasi pekerja kereta api di peron wilayah DPC Kalisat',
  },
  {
    key: 'kalibaru',
    name: 'DPC Kalibaru',
    regionLabel: 'Lintas Pegunungan Gumitir',
    image: pillarRailInfrastructure,
    imageAlt: 'Jalur kereta api pegunungan hijau di wilayah kerja DPC Kalibaru',
  },
  {
    key: 'ketapang',
    name: 'DPC Ketapang',
    regionLabel: 'Ujung Timur Banyuwangi',
    image: heroRailwayOperations,
    imageAlt: 'Perjalanan kereta api di koridor timur wilayah DPC Ketapang',
  },
  {
    key: 'kantor daop',
    name: 'DPC Kantor Daop',
    regionLabel: 'Pusat Administrasi Daerah',
    image: pillarGovernanceForum,
    imageAlt: 'Ruang rapat dan tata kelola organisasi DPC Kantor Daop',
  },
  {
    key: 'tanggul',
    name: 'DPC Tanggul',
    regionLabel: 'Koridor Barat Jember',
    image: pillarTeamBriefing,
    imageAlt: 'Kolaborasi tim pekerja kereta api di lingkungan DPC Tanggul',
  },
];

export function resolveDpcImage(unitName: string): { image: string; alt: string } {
  const lower = unitName.toLowerCase();
  const matched = DPC_SHOWCASE_LIST.find((d) => lower.includes(d.key));
  if (matched) return { image: matched.image, alt: matched.imageAlt };
  return {
    image: heroRailwayOperations,
    alt: `Dokumentasi wilayah kerja ${unitName}`,
  };
}

export interface EditorialGalleryItem {
  id: string;
  src: string;
  title: string;
  caption: string;
  category: string;
  dateLabel?: string;
  location?: string;
}

export const DEFAULT_EDITORIAL_GALLERY: EditorialGalleryItem[] = [
  {
    id: 'gal-1',
    src: heroRailwayOperations,
    title: 'Operasional Lintas Timur Jawa',
    caption: 'Potret perjalanan kereta api penumpang melintasi koridor hijau wilayah kerja Daerah Operasi 9 Jember.',
    category: 'Operasional',
    location: 'Koridor Daop 9 Jember',
  },
  {
    id: 'gal-2',
    src: heroKaiWorkers,
    title: 'Kesiapan Pekerja di Lapangan',
    caption: 'Koordinasi operasional harian antar pekerja perkeretaapian untuk memastikan keselamatan dan kelancaran layanan.',
    category: 'Sumber Daya Manusia',
    location: 'Peron Stasiun',
  },
  {
    id: 'gal-3',
    src: pillarGovernanceForum,
    title: 'Ruang Konsolidasi & Tata Kelola',
    caption: 'Lingkungan rapat dan forum organisasi yang transparan bagi pengurus DPD 9 JEMBER dan seluruh DPC.',
    category: 'Tata Kelola',
    location: 'Sekretariat Daerah',
  },
  {
    id: 'gal-4',
    src: pillarStationHeritage,
    title: 'Warisan & Identitas Perkeretaapian',
    caption: 'Harmoni arsitektur stasiun bersejarah dengan semangat pelayanan modern pekerja kereta api Indonesia.',
    category: 'Identitas',
    location: 'Wilayah Kerja Jember',
  },
  {
    id: 'gal-5',
    src: pillarRailInfrastructure,
    title: 'Jalur & Infrastruktur Lintas',
    caption: 'Keandalan prasarana perkeretaapian yang menghubungkan kota dan wilayah kerja di ujung timur Pulau Jawa.',
    category: 'Infrastruktur',
    location: 'Lintas Pegunungan',
  },
  {
    id: 'gal-6',
    src: pillarTeamBriefing,
    title: 'Kolaborasi & Aspirasi Pekerja',
    caption: 'Komunikasi terbuka antara perwakilan anggota dan pengurus untuk mendorong kesejahteraan bersama.',
    category: 'Organisasi',
    location: 'Daop 9 Jember',
  },
];
