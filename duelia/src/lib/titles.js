// Titres de niveau propres à chaque thème : 8 échelons, du premier niveau au sommet.
// Le titre change aux niveaux 1, 2, 3, 4, 6, 8, 11 et 15 (le dernier se mérite).
export const TITLE_LEVELS = [1, 2, 3, 4, 6, 8, 11, 15]

const LADDERS = {
  'c-calzona': ['Étudiant en médecine', 'Interne', 'Résident', 'Chef des résidents', 'Chirurgien titulaire', 'Chef de service', 'Chef adjoint de la chirurgie', 'Chef de la chirurgie'],
  'culture-g': ['Curieux', 'Touche-à-tout', 'Rat de bibliothèque', 'Esprit vif', 'Érudit', 'Puits de science', 'Sage', 'Encyclopédie vivante'],
  capitales: ['Touriste', 'Routard', 'Voyageur', 'Globe-trotteur', 'Explorateur', 'Cartographe', 'Ambassadeur', 'Diplomate en chef'],
  cinema: ['Spectateur', 'Cinéphile', 'Figurant', 'Second rôle', 'Tête d\'affiche', 'Scénariste', 'Réalisateur', 'Légende du 7e art'],
  sciences: ['Élève curieux', 'Apprenti chimiste', 'Laborantin', 'Doctorant', 'Chercheur', 'Directeur de recherche', 'Académicien', 'Prix Nobel'],
  histoire: ['Paysan', 'Écuyer', 'Chevalier', 'Baron', 'Comte', 'Duc', 'Prince', 'Souverain'],
  musique: ['Auditeur', 'Choriste', 'Musicien de rue', 'Musicien d\'orchestre', 'Soliste', 'Compositeur', 'Chef d\'orchestre', 'Virtuose'],
  foot: ['Supporter', 'Joueur de district', 'Remplaçant', 'Titulaire', 'Capitaine', 'International', 'Ballon d\'or', 'Légende du ballon rond'],
  'jeux-video': ['Joueur du dimanche', 'Joueur assidu', 'Chasseur de trophées', 'Speedrunner', 'Joueur pro', 'Champion d\'e-sport', 'Boss final', 'Légende du jeu vidéo'],
  animaux: ['Promeneur', 'Observateur', 'Naturaliste', 'Garde forestier', 'Soigneur', 'Vétérinaire', 'Zoologiste', 'Roi de la savane'],
  gastronomie: ['Plongeur', 'Commis', 'Cuisinier', 'Chef de partie', 'Sous-chef', 'Chef', 'Chef étoilé', 'Chef trois étoiles'],
  expressions: ['Bavard', 'Beau parleur', 'Conteur', 'Orateur', 'Lettré', 'Linguiste', 'Académicien', 'Immortel'],
  france: ['Touriste', 'Randonneur', 'Voyageur', 'Guide local', 'Explorateur', 'Géographe', 'Cartographe', 'Tour de France vivant'],
  drapeaux: ['Supporter', 'Porte-drapeau', 'Collectionneur', 'Vexillophile', 'Diplomate', 'Ambassadeur', 'Vexillologue', 'Maître des drapeaux'],
  corps: ['Patient', 'Secouriste', 'Étudiant en médecine', 'Infirmier', 'Interne', 'Médecin', 'Professeur de médecine', 'Prix Nobel de médecine'],
  litterature: ['Lecteur', 'Rat de bibliothèque', 'Critique', 'Libraire', 'Écrivain', 'Prix Goncourt', 'Académicien', 'Immortel'],
  art: ['Visiteur', 'Amateur d\'art', 'Apprenti peintre', 'Artiste', 'Galeriste', 'Critique d\'art', 'Conservateur', 'Maître de la Renaissance'],
  inventions: ['Bricoleur', 'Curieux', 'Apprenti inventeur', 'Ingénieur', 'Chercheur', 'Breveté', 'Génie', 'Léonard de Vinci'],
  sports: ['Supporter', 'Sportif du dimanche', 'Licencié', 'Athlète', 'Champion régional', 'Champion national', 'Médaillé olympique', 'Légende olympique'],
  monuments: ['Touriste', 'Routard', 'Guide', 'Archéologue', 'Architecte', 'Explorateur', 'Bâtisseur', 'Gardien des merveilles'],
  'chanson-francaise': ['Auditeur', 'Chanteur de salle de bain', 'Pilier de karaoké', 'Choriste', 'Chanteur de bal', 'Tête d\'affiche', 'Victoire de la musique', 'Monument de la chanson'],
  'annees-80-90': ['Né trop tard', 'Collectionneur de Pogs', 'Fan du Club Dorothée', 'Roi du Walkman', 'Maître du Tamagotchi', 'Champion du Minitel', 'Enfant du Top 50', 'Légende des années 80'],
  'tele-realite': ['Téléspectateur', 'Candidat au casting', 'Nominé', 'Rescapé du conseil', 'Finaliste', 'Gagnant de la cagnotte', 'Star de la télé-réalité', 'Légende du Loft'],
  'marvel': ['Civil', 'Agent du S.H.I.E.L.D.', 'Recrue', 'Gardien de la Galaxie', 'Avenger', 'Sorcier suprême', 'Porteur du Gant', 'Je suis Iron Man'],
  'biathlon': ['Spectateur', 'Fondeur du dimanche', 'Tireur couché', 'Tireur debout', 'Sans-faute', 'Dossard rouge', 'Dossard jaune', 'Gros globe de cristal'],
  'one-piece': ['Mousse', 'Pirate d\'East Blue', 'Chasseur de primes', 'Supernova', 'Grand Corsaire', 'Commandant', 'Empereur', 'Roi des pirates'],
  'nintendo': ['Joueur du dimanche', 'Goomba', 'Toad', 'Champion de Mario Kart', 'Héros d\'Hyrule', 'Maître Pokémon', 'Smasheur', 'Shigeru Miyamoto'],
  'taylor-swift': ['Curieux', 'Fan de Fearless', 'Fan de Red', 'Swiftie', 'Chasseur d\'easter eggs', 'Porteur de bracelets', 'Mastermind', 'Taylor\'s Version'],
  'one-direction': ['Curieux', 'Auditionné', 'Directioner', 'Fan de la première heure', 'Up All Night', 'Midnight Memories', 'Membre honoraire', 'Sixième membre'],
  'sex-and-the-city': ['Célibataire', 'Lectrice du New York Star', 'Fan de Cosmo', 'Amie de Stanford', 'Accro aux Manolo', 'Reine du brunch', 'Icône de Manhattan', 'Carrie Bradshaw'],
  'star-academy': ['Fan du canapé', 'Candidat au casting', 'Élève du château', 'Nommé du jeudi', 'Immunisé', 'Finaliste', 'Star du prime', 'Vainqueur de la Star Ac\''],
  noel: ['Grinch grognon', 'Lutin stagiaire', 'Décorateur de sapin', 'Chanteur de Douce nuit', 'Renne de tête', 'Rudolph', 'Mère Noël', 'Père Noël en personne'],
  'rap-francais': ['Auditeur de Skyrock', 'Rappeur de salle de bain', 'Roi du freestyle', 'Kickeur de punchlines', 'Disque d\'or', 'Disque de platine', 'Tête d\'affiche', 'Légende du rap game'],
  'mylene-farmer': ['Curieux désenchanté', 'Auditeur de Libertine', 'Fan de Sans contrefaçon', 'Danseur de XXL', 'Habitué de Bercy', 'Membre du Mylenium', 'Rousse d\'honneur', 'Mylène en personne'],
  'seigneur-des-anneaux': ['Hobbit casanier', 'Voyageur de Bree', 'Rôdeur du Nord', 'Membre de la Communauté', 'Cavalier du Rohan', 'Gardien de Minas Tirith', 'Porteur de l\'Anneau', 'Roi du Gondor'],
  'koh-lanta': ['Touriste égaré', 'Aventurier du premier jour', 'Gardien du feu', 'Pêcheur de bénitiers', 'Ambassadeur', 'Porteur du collier', 'Roi des poteaux', 'Vainqueur de Koh-Lanta'],
  'jeux-jouets': ['Joueur du dimanche', 'Lanceur de dés', 'Bâtisseur de LEGO', 'Roi de la belote', 'Stratège de Catan', 'Maître du Cluedo', 'Grand maître des échecs', 'Roi du jeu de société'],
  'repliques-cultes': ['Spectateur endormi', 'Cinéphile du dimanche', 'Habitué du ciné-club', 'Récitant de Tontons', 'Imitateur de Jacquouille', 'Dialoguiste', 'Héritier d\'Audiard', 'Légende du cinéma'],
  'qui-pokemon': ['Pokémon sauvage', 'Dresseur débutant', 'Gamin de Bourg Palette', 'Détenteur de badges', 'Dresseur confirmé', 'Membre du Conseil 4', 'Maître Pokémon', 'Professeur Chen'],
  jul: ['Touriste du Vieux-Port', 'Auditeur de Skyrock', 'Fan de Tchikita', 'Pilote de cross', 'Membre de la Team JuL', 'Disque d\'or', 'Disque de platine', 'D\'or et de platine'],
  'films-francais': ['Spectateur du dimanche', 'Abonné au ciné', 'Fan de Louis de Funès', 'Habitué de la Nouvelle Vague', 'Pilier de cinémathèque', 'Juré de Cannes', 'Lauréat du César', 'Palme d\'or'],
  'bridgerton': ['Simple domestique', 'Débutante timide', 'Lectrice de Whistledown', 'Invitée du bal masqué', 'Rivale de Cressida', 'Diamant de la saison', 'Vicomtesse Bridgerton', 'Lady Whistledown'],
  'plantes-nature': ['Arroseur distrait', 'Cueilleur de pâquerettes', 'Jardinier du dimanche', 'Promeneur des bois', 'Ramasseur de cèpes', 'Herboriste', 'Botaniste', 'Esprit de la forêt'],
  'celine-dion': ['Fan de karaoké', 'Chanteur de douche', 'Spectateur de l\'Eurovision', 'Passager du Titanic', 'Fan du Québec', 'Habitué de Las Vegas', 'Voix de Charlemagne', 'Diva absolue'],
  'code-de-la-route': ['Piéton distrait', 'Élève de l\'auto-école', 'Conducteur accompagné', 'Recalé au créneau', 'Jeune conducteur', 'Permis 12 points', 'Moniteur d\'auto-école', 'Inspecteur du permis'],
  'enfance-2000': ['Bébé du bug de l\'an 2000', 'Fan de TF! Jeunesse', 'Tresseur de scoubidous', 'Dresseur de Pokémon', 'Roi du wizz', 'Champion de Wii Sports', 'Danseur de Tecktonik', 'Légende des années 2000'],
  'enfance-2010': ['Bébé des années 2000', 'Fan de Gulli', 'Tresseur de Rainbow Loom', 'Lanceur de Beyblade', 'Dabeur de récré', 'Bâtisseur Minecraft', 'Roi du bottle flip', 'Légende des années 2010'],
  'comedie-musicale': ['Spectateur du dernier rang', 'Fredonneur d\'entracte', 'Figurant', 'Membre du chœur', 'Doublure', 'Premier rôle', 'Star de Broadway', 'Légende de la scène'],
  'cinquante-nuances': ['Lectrice timide', 'Étudiante en littérature', 'Vendeuse de quincaillerie', 'Passagère de Charlie Tango', 'Invitée du bal masqué', 'Déesse intérieure', 'Mademoiselle Steele', 'Madame Grey'],
  logique: ['Esprit embrumé', 'Compteur sur ses doigts', 'Chasseur d\'intrus', 'Déchiffreur de suites', 'Résolveur d\'énigmes', 'Logicien', 'Cerveau d\'acier', 'Génie de la logique'],
  'game-of-thrones': ['Sauvageon', 'Corneille de la Garde', 'Écuyer', 'Chevalier', 'Seigneur de Winterfell', 'Main du Roi', 'Mère des dragons', 'Roi des Sept Couronnes'],
  violetta: ['Fan timide', 'Candidate à l\'audition', 'Élève du Studio 21', 'Membre de la bande', 'Star de YouMix', 'Diva du On Beat', 'Supernova', 'Violetta en personne'],
  dinosaures: ['Œuf de dino', 'Bébé raptor', 'Chercheur de fossiles', 'Fan de Jurassic Park', 'Paléontologue en herbe', 'Paléontologue', 'Gardien du Mésozoïque', 'T. rex suprême'],
  logos: ['Consommateur', 'Lèche-vitrine', 'Fan de pubs', 'Chasseur de logos', 'Expert en slogans', 'Publicitaire', 'Directeur artistique', 'Roi du branding'],
  zelda: ['Kokiri sans fée', 'Apprenti épéiste', 'Aventurier d\'Hyrule', 'Chasseur de Bokoblins', 'Explorateur de sanctuaires', 'Prodige', 'Héros du Temps', 'Porteur de la Triforce'],
  food: ['Grignoteur', 'Petit creux', 'Gourmand', 'Gourmet', 'Fine bouche', 'Foodie', 'Critique gastronomique', 'Ogre du buffet'],
  'the-100': ['Délinquant', 'Débarqué', 'Terrien', 'Guerrier de Trikru', 'Natblida', 'Wanheda', 'Heda', 'Survivant de Praimfaya'],
  'hunger-games': ['Habitant du 12', 'Tribut', 'Survivant', 'Carrière', 'Mentor', 'Vainqueur', 'Geai moqueur', 'Fille du feu'],
  'pop-girlies': ['Fan', 'Stan', 'Choriste', 'Danseuse', 'Popstar', 'Diva', 'Icône', 'Queen'],
  'petite-maison': ['Voyageur', 'Pionnier', 'Écolier', 'Fermier', 'Voisin', 'Habitant de Walnut Grove', 'Ami des Ingalls', 'Demi-portion'],
  'ici-tout-commence': ['Plongeur', 'Commis', 'Élève de première année', 'Chef de partie', 'Second', 'Chef de cuisine', 'Professeur à l\'Institut', 'Chef étoilé'],
  'secret-story': ['Téléspectateur', 'Nominé', 'Habitant', 'Buzzeur', 'Complice de La Voix', 'Finaliste', 'Gagnant', 'Gardien des secrets'],
  voitures: ['Piéton', 'Apprenti conducteur', 'Jeune permis', 'Copilote', 'Mécano', 'Pilote', 'Champion de rallye', 'Légende des circuits'],
  'quel-animal': ['Promeneur', 'Curieux', 'Observateur', 'Photographe', 'Naturaliste', 'Explorateur', 'Zoologiste', 'Maître des bêtes'],
  orthographe: ['Faute de frappe', 'Écolier', 'Bon élève', 'Relecteur', 'Plume habile', 'Correcteur', 'Grammairien', 'Académicien'],
  anglais: ['Beginner', 'Débutant', 'Élève appliqué', 'Bilingue en herbe', 'Voyageur', 'Interprète', 'Traducteur', 'Native speaker'],
  'dessins-animes': ['Spectateur du mercredi', 'Fan de génériques', 'Collectionneur de DVD', 'Dessinateur', 'Animateur', 'Réalisateur', 'Créateur de studio', 'Légende de l\'animation'],
  mythologie: ['Simple mortel', 'Héros', 'Demi-dieu', 'Oracle', 'Titan', 'Dieu mineur', 'Olympien', 'Roi de l\'Olympe'],
  'c-series-cultes': ['Téléspectateur', 'Binge-watcheur', 'Sériephile', 'Critique', 'Scénariste', 'Producteur', 'Showrunner', 'Légende du petit écran'],
  'c-desperate': ['Nouvelle arrivante', 'Voisine', 'Commère du quartier', 'Reine du barbecue', 'Joueuse de poker', 'Pilier de Wisteria Lane', 'Gardienne des secrets', 'Reine de Wisteria Lane'],
  'c-greys': ['Externe', 'Interne', 'Résident', 'Résident en chef', 'Titulaire', 'Chef de service', 'Chef de la chirurgie', 'Légende du Grey Sloan'],
  'c-friends': ['Client du Central Perk', 'Voisin de palier', 'Colocataire', 'Habitué du canapé', 'Ami de Gunther', 'Septième ami', 'Pilier de la bande', 'Légende de Central Perk'],
  'c-potter': ['Moldu', 'Élève de première année', 'Préfet', 'Attrapeur', 'Préfet-en-chef', 'Auror', 'Professeur', 'Directeur de Poudlard'],
  'c-gossip': ['Lecteur du blog', 'Élève de Constance', 'Habitué des marches du Met', 'Invité du gala', 'Membre de la cour', 'Héritier de l\'Upper East Side', 'Reine B', 'Gossip Girl'],
  'c-pop2000': ['Auditeur de radio', 'Fan de clips', 'Chanteur sous la douche', 'Candidat de télé-crochet', 'Choriste', 'Star montante', 'Tête d\'affiche', 'Icône des années 2000'],
  'c-eras': ['Fan en tribune', 'Faiseur de bracelets', 'Swiftie', 'Danseur de la fosse', 'Choriste', 'Danseur de la troupe', 'Musicien du groupe', 'Légende des Eras'],
  'c-villa': ['Cœur brisé', 'Célibataire', 'Prétendant', 'Séducteur', 'Expert en séduction', 'Love coach stagiaire', 'Love coach', 'Légende de la Villa'],
  'c-disney': ['Visiteur du parc', 'Fan de dessins animés', 'Collectionneur', 'Animateur stagiaire', 'Animateur', 'Réalisateur', 'Imagineer', 'Légende du royaume enchanté'],
  'c-espace': ['Observateur du ciel', 'Astronome amateur', 'Cadet de l\'espace', 'Astronaute', 'Commandant de bord', 'Directeur de vol', 'Explorateur stellaire', 'Seigneur des galaxies'],
}

// Pour les thèmes créés par les joueurs : une échelle selon la catégorie, sinon une échelle générique.
const BY_CATEGORY = {
  'Cinéma & TV': LADDERS['c-series-cultes'],
  'Géographie': LADDERS.capitales,
  'Sciences': LADDERS.sciences,
  'Histoire': LADDERS.histoire,
  'Musique': LADDERS.musique,
  'Sport': ['Supporter', 'Amateur', 'Remplaçant', 'Titulaire', 'Capitaine', 'International', 'Champion', 'Légende du sport'],
  'Jeux vidéo': LADDERS['jeux-video'],
  'Nature': LADDERS.animaux,
  'Cuisine': LADDERS.gastronomie,
  'Langue': LADDERS.expressions,
}
const GENERIC = ['Curieux', 'Amateur', 'Connaisseur', 'Passionné', 'Spécialiste', 'Expert', 'Maître', 'Légende']

export const ladderFor = (topic) =>
  (topic && (topic.ladder || LADDERS[topic.id] || BY_CATEGORY[topic.category])) || GENERIC

export function topicTitle(topic, level) {
  const ladder = ladderFor(topic)
  let i = 0
  TITLE_LEVELS.forEach((min, k) => { if (level >= min) i = k })
  return ladder[i]
}

// Le prochain titre à décrocher, et à quel niveau.
export function nextTitle(topic, level) {
  const k = TITLE_LEVELS.findIndex(min => min > level)
  return k === -1 ? null : { level: TITLE_LEVELS[k], title: ladderFor(topic)[k] }
}
