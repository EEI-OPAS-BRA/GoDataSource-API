'use strict';

const app = require('../../server/server');
const got = require('got');
const _ = require('lodash');
const Config = require('../../server/config.json');

// CNES ( Cadastro Nacional de Estabelecimentos de Saúde ) - Ministério da Saúde open data api
const CNES_URL = _.get(Config, 'cnes.url', 'https://apidadosabertos.saude.gov.br/cnes').replace(/\/+$/, '');
const CNES_TIMEOUT = _.get(Config, 'cnes.timeout', 15000);
const CNES_CACHE_TTL = _.get(Config, 'cnes.cacheTTL', 24 * 60 * 60 * 1000);
const CNES_MAX_CODES = 500;
const CNES_CONCURRENCY = 5;

// columns of the CNES dictionary ( same key column used by the lookup rule: ID_UNIDADE )
const CNES_COLUMNS = [
  'ID_UNIDADE',
  'Unidade notificadora',
  'CNES_ENDERECO',
  'CNES_MUNICIPIO',
  'CNES_TELEFONE',
  'CNES_LATITUDE',
  'CNES_LONGITUDE'
];

// establishments already requested ( code => { at, establishment } - establishment is null if the code doesn't exist )
const cnesCache = new Map();

/**
 * Establishment returned by the CNES api => dictionary row ( values kept as text )
 */
const cnesEstablishmentToRow = (establishment) => {
  const text = (value) => value === null || value === undefined ? '' : value.toString().trim();
  return {
    ID_UNIDADE: text(establishment.codigo_cnes).padStart(7, '0'),
    'Unidade notificadora': text(establishment.nome_fantasia) || text(establishment.nome_razao_social),
    CNES_ENDERECO: [
      establishment.endereco_estabelecimento,
      establishment.numero_estabelecimento,
      establishment.bairro_estabelecimento
    ].map(text).filter((value) => !!value).join(', '),
    CNES_MUNICIPIO: text(establishment.codigo_municipio),
    CNES_TELEFONE: text(establishment.numero_telefone_estabelecimento),
    CNES_LATITUDE: text(establishment.latitude_estabelecimento_decimo_grau),
    CNES_LONGITUDE: text(establishment.longitude_estabelecimento_decimo_grau)
  };
};

/**
 * Retrieve an establishment from the CNES api ( cached, as returned by the api )
 * - resolves null if the code doesn't exist, rejects if the api couldn't be reached
 */
const getCnesEstablishment = (code) => {
  const cached = cnesCache.get(code);
  if (
    cached &&
    Date.now() - cached.at < CNES_CACHE_TTL
  ) {
    return Promise.resolve(cached.establishment);
  }

  return got(`${CNES_URL}/estabelecimentos/${code}`, {
    responseType: 'json',
    timeout: CNES_TIMEOUT,
    retry: 1,
    headers: {
      'user-agent': 'GoData'
    }
  })
    .then((response) => {
      const establishment = response.body && response.body.codigo_cnes !== undefined ?
        response.body :
        null;
      cnesCache.set(code, {
        at: Date.now(),
        establishment
      });
      return establishment;
    })
    .catch((err) => {
      // code doesn't exist
      if (
        err.response &&
        err.response.statusCode === 404
      ) {
        cnesCache.set(code, {
          at: Date.now(),
          establishment: null
        });
        return null;
      }

      // api not available - try again next time
      throw err;
    });
};

// health units listed by municipality ( unit responsible for the follow-up of a person )
// - only care units ( health centers, polyclinics, hospitals, emergency ... ), private offices / clinics ( type 36, 22 ) are thousands in big cities
const CNES_UNIT_TYPES = _.get(Config, 'cnes.unitTypes', [1, 2, 4, 5, 7, 15, 20, 21, 50, 62, 72, 73]);
const CNES_PAGE_SIZE = 20;
const CNES_MAX_PAGES = 150;
const CNES_SEARCH_MAX_RESULTS = 100;
// only units with SUS service ( many private clinics are registered as polyclinics )
const CNES_ONLY_SUS = _.get(Config, 'cnes.onlySus', true);
const municipalityCache = new Map();

// municipality of a location ( OpenStreetMap reverse geocoding + IBGE codes ) - coordinates are rounded ( ~1 km ), only the municipality is needed
const NOMINATIM_URL = _.get(Config, 'cnes.reverseGeocodeUrl', 'https://nominatim.openstreetmap.org/reverse');
const IBGE_URL = _.get(Config, 'cnes.ibgeUrl', 'https://servicodados.ibge.gov.br/api/v1/localidades');
const REVERSE_GEOCODE_ENABLED = _.get(Config, 'cnes.reverseGeocode', true);
const reverseGeocodeCache = new Map();
const ibgeStateCache = new Map();

// states with a single municipality ( OpenStreetMap returns the administrative regions as "city", e.g. Plano Piloto, Taguatinga )
const SINGLE_MUNICIPALITY_STATES = {
  DF: '530010'
};

/**
 * Text for comparing ( lower case, without accents )
 */
const normalizeText = (value) => (value || '')
  .toString()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/\s+/g, ' ')
  .trim();

/**
 * Establishment returned by the CNES api => health unit
 */
const cnesEstablishmentToUnit = (establishment) => {
  const text = (value) => value === null || value === undefined ? '' : value.toString().trim();
  const number = (value) => value === null || value === undefined || value === '' || isNaN(Number(value)) ? null : Number(value);
  return {
    cnes: text(establishment.codigo_cnes).padStart(7, '0'),
    name: text(establishment.nome_fantasia) || text(establishment.nome_razao_social),
    corporateName: text(establishment.nome_razao_social),
    address: [
      establishment.endereco_estabelecimento,
      establishment.numero_estabelecimento
    ].map(text).filter((value) => !!value).join(', '),
    neighborhood: text(establishment.bairro_estabelecimento),
    postalCode: text(establishment.codigo_cep_estabelecimento),
    municipalityCode: text(establishment.codigo_municipio),
    phone: text(establishment.numero_telefone_estabelecimento),
    type: number(establishment.codigo_tipo_unidade),
    lat: number(establishment.latitude_estabelecimento_decimo_grau),
    lng: number(establishment.longitude_estabelecimento_decimo_grau),
    sus: text(establishment.estabelecimento_faz_atendimento_ambulatorial_sus).toUpperCase() === 'SIM',
    disabled: !!establishment.codigo_motivo_desabilitacao_estabelecimento
  };
};

/**
 * CNES api request
 */
const cnesRequest = (path) => got(`${CNES_URL}${path}`, {
  responseType: 'json',
  timeout: CNES_TIMEOUT,
  retry: 1,
  headers: {
    'user-agent': 'GoData'
  }
}).then((response) => response.body);

/**
 * Health units of a municipality ( cached )
 * @param municipalityCode IBGE code with 6 digits ( CNES format )
 */
const getMunicipalityUnits = (municipalityCode) => {
  const cached = municipalityCache.get(municipalityCode);
  if (
    cached &&
    Date.now() - cached.at < CNES_CACHE_TTL
  ) {
    return cached.promise;
  }

  // all pages of each unit type ( types in parallel, pages in sequence - the api returns only 20 per page and blocks bursts )
  const loadType = (type) => {
    const units = [];
    const page = (index) => cnesRequest(`/estabelecimentos?codigo_municipio=${municipalityCode}&codigo_tipo_unidade=${type}&limit=${CNES_PAGE_SIZE}&offset=${index * CNES_PAGE_SIZE}`)
      .then((body) => {
        const items = body && Array.isArray(body.estabelecimentos) ? body.estabelecimentos : [];
        items.forEach((item) => units.push(cnesEstablishmentToUnit(item)));
        return items.length === CNES_PAGE_SIZE && index + 1 < CNES_MAX_PAGES ?
          page(index + 1) :
          units;
      });
    return page(0);
  };
  const promise = Promise.all(CNES_UNIT_TYPES.map(loadType))
    .then((lists) => _.uniqBy(_.flatten(lists), 'cnes').filter((unit) => !unit.disabled))
    .catch((err) => {
      // try again next time
      municipalityCache.delete(municipalityCode);
      throw err;
    });
  municipalityCache.set(municipalityCode, {
    at: Date.now(),
    promise
  });
  return promise;
};

/**
 * Municipality ( IBGE code with 6 digits ) of a location
 * - resolves undefined if it can't be determined
 */
const getMunicipalityFromLocation = (lat, lng) => {
  if (!REVERSE_GEOCODE_ENABLED) {
    return Promise.resolve(undefined);
  }

  // rounded coordinates ( ~1 km )
  const roundedLat = Math.round(lat * 100) / 100;
  const roundedLng = Math.round(lng * 100) / 100;
  const key = `${roundedLat},${roundedLng}`;
  if (reverseGeocodeCache.has(key)) {
    return reverseGeocodeCache.get(key);
  }

  const promise = got(NOMINATIM_URL, {
    searchParams: {
      format: 'jsonv2',
      lat: roundedLat,
      lon: roundedLng,
      zoom: 10,
      addressdetails: 1,
      extratags: 1
    },
    responseType: 'json',
    timeout: CNES_TIMEOUT,
    retry: 1,
    headers: {
      'user-agent': 'GoData',
      'accept-language': 'pt-BR'
    }
  })
    .then((response) => {
      const address = response.body && response.body.address ? response.body.address : {};
      // IBGE code of the municipality boundary ( district codes start with the municipality code, e.g. 53001080506 => 5300108 )
      const extratags = response.body && response.body.extratags ? response.body.extratags : {};
      const ibgeCode = (extratags['IBGE:GEOCODIGO'] || extratags['ibge:geocodigo'] || '').toString().replace(/\D/g, '');
      if (
        ibgeCode.length >= 7 &&
        response.body.address &&
        response.body.address.country_code === 'br'
      ) {
        return ibgeCode.substring(0, 6);
      }

      // otherwise by name
      const state = (address['ISO3166-2-lvl4'] || '').replace(/^BR-/, '');
      if (!/^[A-Z]{2}$/.test(state)) {
        return undefined;
      }

      // only one municipality in the state ( Distrito Federal => Brasília )
      if (SINGLE_MUNICIPALITY_STATES[state]) {
        return SINGLE_MUNICIPALITY_STATES[state];
      }

      // names that may be the municipality ( the "city" may be a district / region )
      const names = _.uniq([
        address.municipality,
        address.city,
        address.town,
        address.village,
        address.county,
        address.city_district
      ].filter((name) => !!name).map(normalizeText));
      if (!names.length) {
        return undefined;
      }

      // IBGE municipalities of the state
      if (!ibgeStateCache.has(state)) {
        ibgeStateCache.set(
          state,
          got(`${IBGE_URL}/estados/${state}/municipios`, {
            responseType: 'json',
            timeout: CNES_TIMEOUT,
            retry: 1,
            headers: {
              'user-agent': 'GoData'
            }
          })
            .then((ibgeResponse) => Array.isArray(ibgeResponse.body) ? ibgeResponse.body : [])
            .catch((err) => {
              ibgeStateCache.delete(state);
              throw err;
            })
        );
      }
      return ibgeStateCache.get(state).then((municipalities) => {
        for (const name of names) {
          const found = municipalities.find((item) => normalizeText(item.nome) === name);
          if (found) {
            return found.id.toString().substring(0, 6);
          }
        }
        return undefined;
      });
    })
    .catch((err) => {
      reverseGeocodeCache.delete(key);
      throw err;
    });
  reverseGeocodeCache.set(key, promise);
  return promise;
};

/**
 * Distance in km between two points
 */
const distanceKm = (lat1, lng1, lat2, lng2) => {
  const rad = (value) => value * Math.PI / 180;
  const dLat = rad(lat2 - lat1);
  const dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

module.exports = function (ImportTreatmentDictionary) {
  // system dictionaries are loaded on startup ( server/boot/09-importTreatmentDictionaries.js ) and are read-only
  ImportTreatmentDictionary.helpers = {};

  /**
   * Retrieve establishments from CNES ( used by the import treatments when the CNES dictionary wasn't loaded / doesn't have the code )
   * @param codes CNES codes separated by comma
   * @param options
   * @param callback
   */
  ImportTreatmentDictionary.cnesEstablishments = function (codes, options, callback) {
    // codes ( only numbers, without leading zeros, unique )
    const list = _.uniq(
      (codes || '')
        .toString()
        .split(/[,;\s]+/)
        .map((code) => code.trim().replace(/^0+(?=\d)/, ''))
        .filter((code) => /^\d{1,7}$/.test(code))
    ).slice(0, CNES_MAX_CODES);

    const result = {
      columns: CNES_COLUMNS,
      rows: [],
      notFound: [],
      failed: []
    };

    // retrieve establishments ( a few at a time, to not overload the api )
    let index = 0;
    const next = () => {
      if (index >= list.length) {
        return Promise.resolve();
      }
      const code = list[index++];
      return getCnesEstablishment(code)
        .then((establishment) => {
          if (establishment) {
            result.rows.push(cnesEstablishmentToRow(establishment));
          } else {
            result.notFound.push(code);
          }
        })
        .catch((err) => {
          result.failed.push(code);
          if (options && options.remotingContext && options.remotingContext.req && options.remotingContext.req.logger) {
            options.remotingContext.req.logger.warn(`[CNES] Failed to retrieve establishment ${code}: ${err.message}`);
          }
        })
        .then(next);
    };

    Promise.all(_.times(Math.min(CNES_CONCURRENCY, list.length), next))
      .then(() => callback(null, result))
      .catch(callback);
  };

  /**
   * Search health units in CNES ( unit responsible for the follow-up of a person )
   * - q with only numbers ( up to 7 digits ) => CNES code
   * - otherwise units of the municipality ( IBGE code, e.g. from the postal code; or from the location ) whose name / address contains the words of q
   * - sorted by the distance to lat / lng when provided, otherwise units of the neighborhood first, then by name
   * @param municipality IBGE code ( 6 or 7 digits )
   * @param q CNES code / name / address
   * @param lat
   * @param lng
   * @param neighborhood
   * @param limit
   * @param options
   * @param callback
   */
  ImportTreatmentDictionary.cnesSearch = function (municipality, q, lat, lng, neighborhood, limit, options, callback) {
    const text = (q || '').toString().trim();
    const hasLocation = typeof lat === 'number' && typeof lng === 'number' && !isNaN(lat) && !isNaN(lng) &&
      Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
    const max = Math.min(Math.max(parseInt(limit, 10) || 30, 1), CNES_SEARCH_MAX_RESULTS);
    const withDistance = (unit) => Object.assign({}, unit, {
      distance: hasLocation && typeof unit.lat === 'number' && typeof unit.lng === 'number' ?
        Math.round(distanceKm(lat, lng, unit.lat, unit.lng) * 100) / 100 :
        null
    });

    // CNES code
    if (/^\d{1,7}$/.test(text.replace(/\D/g, '')) && /^[\d\s.-]+$/.test(text)) {
      // don't return the promise, the remote method would answer twice
      getCnesEstablishment(text.replace(/\D/g, '').replace(/^0+(?=\d)/, ''))
        .then((establishment) => {
          if (!establishment) {
            return callback(null, {
              municipality: undefined,
              units: [],
              total: 0
            });
          }
          const unit = withDistance(cnesEstablishmentToUnit(establishment));
          callback(null, {
            municipality: unit.municipalityCode,
            units: [unit],
            total: 1
          });
        })
        .catch(() => callback(app.utils.apiError.getError('EXTERNAL_API_CONNECTION_ERROR', {
          serviceName: 'CNES',
          error: 'CNES unavailable'
        })));
      return;
    }

    // municipality
    const municipalityCode = (municipality || '').toString().replace(/\D/g, '');
    const municipalityPromise = municipalityCode.length >= 6 ?
      Promise.resolve(municipalityCode.substring(0, 6)) :
      (hasLocation ? getMunicipalityFromLocation(lat, lng).catch(() => undefined) : Promise.resolve(undefined));

    municipalityPromise
      .then((code) => {
        if (!code) {
          return callback(null, {
            municipality: undefined,
            municipalityRequired: true,
            units: [],
            total: 0
          });
        }
        return getMunicipalityUnits(code)
          .then((units) => {
            // filter by words
            const words = normalizeText(text).split(' ').filter((word) => !!word);
            let found = units
              .filter((unit) => {
                if (
                  CNES_ONLY_SUS &&
                  !unit.sus
                ) {
                  return false;
                }
                if (!words.length) {
                  return true;
                }
                const haystack = normalizeText(`${unit.name} ${unit.corporateName} ${unit.address} ${unit.neighborhood}`);
                return words.every((word) => haystack.includes(word));
              })
              .map(withDistance);

            // sort
            const neighborhoodKey = normalizeText(neighborhood);
            found = _.sortBy(found, [
              (unit) => unit.distance === null ? Number.MAX_VALUE : unit.distance,
              (unit) => neighborhoodKey && normalizeText(unit.neighborhood) === neighborhoodKey ? 0 : 1,
              (unit) => normalizeText(unit.name)
            ]);

            callback(null, {
              municipality: code,
              units: found.slice(0, max),
              total: found.length
            });
          });
      })
      .catch(() => callback(app.utils.apiError.getError('EXTERNAL_API_CONNECTION_ERROR', {
        serviceName: 'CNES',
        error: 'CNES unavailable'
      })));
  };
};
