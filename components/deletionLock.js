'use strict';

const _ = require('lodash');
const apiError = require('./apiError');
const localizationHelper = require('./localizationHelper');
const Platform = require('./platform');
const addressConstants = require('./baseModelOptions/address').constants;

const getAddressType = (address) => address.typeId || addressConstants.usualPlaceOfResidenceType;

// items with the same key that don't have different values in the other field
const isSameByKey = (key, field) => (saved, sent) => saved[key] === sent[key] &&
  (saved[field] === undefined || sent[field] === undefined || saved[field] === sent[field]);

/**
 * Lists of a person that the outbreak can protect against deletion
 * - option: outbreak property that enables the protection
 * - contentFields: an item without a value in any of them is empty
 * - mainField: clearing it is the same as clearing the item
 * - isSame: check if an imported item is the saved one; receives the contents and the items
 * - update: update the saved item with the imported one
 */
const lists = [
  {
    property: 'addresses',
    option: 'preventAddressDeletion',
    errorCode: 'ADDRESS_DELETION_NOT_ALLOWED',
    contentFields: [
      'locationId', 'city', 'addressLine1', 'postalCode', 'logradouro', 'numero', 'complemento', 'bairro',
      'geoLocation', 'phoneNumber', 'emailAddress', 'healthUnitCnes'
    ],
    // a person can have only one current address and only one notification address
    isSame: (savedContent, sentContent, saved, sent) => getAddressType(saved) === getAddressType(sent) &&
      [addressConstants.usualPlaceOfResidenceType, addressConstants.notificationType].includes(getAddressType(saved)),
    // combining the fields of two addresses could result in one that doesn't exist
    update: (saved, sent) => sent
  },
  {
    property: 'documents',
    option: 'preventVaccineDocumentDeletion',
    errorCode: 'DOCUMENT_DELETION_NOT_ALLOWED',
    contentFields: ['type', 'number'],
    mainField: 'number',
    isSame: isSameByKey('type', 'number'),
    update: (saved, sent) => Object.assign({}, saved, _.pickBy(sent, hasValue))
  },
  {
    property: 'vaccinesReceived',
    option: 'preventVaccineDocumentDeletion',
    errorCode: 'VACCINE_DELETION_NOT_ALLOWED',
    contentFields: ['vaccine', 'date', 'status'],
    mainField: 'vaccine',
    isSame: isSameByKey('vaccine', 'date'),
    update: (saved, sent) => Object.assign({}, saved, _.pickBy(sent, hasValue))
  }
];

function hasValue(value) {
  if (typeof value === 'string') {
    return !!value.trim();
  }
  return _.isPlainObject(value) ?
    _.some(value, hasValue) :
    value !== undefined && value !== null;
}

/**
 * Get the filled fields of an item, in a format that can be compared
 */
function getContent(list, item) {
  return _.mapValues(
    _.pickBy(_.pick(item, list.contentFields), hasValue),
    (value, field) => {
      if (field === 'date') {
        return localizationHelper.toMoment(value).format('YYYY-MM-DD');
      }
      return typeof value === 'string' ? value.trim() : value;
    }
  );
}

function getItems(list, person) {
  const items = person[list.property];
  return Array.isArray(items) ?
    items.filter((item) => item).map((item) => typeof item.toJSON === 'function' ? item.toJSON() : item) :
    [];
}

/**
 * Check if there are fewer filled items than before
 * The id of the items isn't sent to the clients, so there is no way to know which one was removed
 */
function losesItems(list, before, after) {
  const count = (items, isFilled) => items.map((item) => getContent(list, item)).filter(isFilled).length;
  return [
    (content) => !_.isEmpty(content),
    (content) => list.mainField && content[list.mainField] !== undefined
  ].some((isFilled) => count(after, isFilled) < count(before, isFilled));
}

/**
 * Check if the update reaches the list without sending it, e.g. "documents.0.number" or { $unset: { documents: 1 } }
 */
function isChangedIndirectly(list, data) {
  const isInList = (path) => path === list.property || _.startsWith(path, `${list.property}.`);
  return Object.keys(data).some((key) => key.startsWith('$') ?
    _.flatten(_.toPairs(data[key])).some(isInList) :
    key !== list.property && isInList(key));
}

/**
 * Update the saved items with the imported ones, keeping those that aren't in the file
 */
function keepSavedItems(list, saved, sent) {
  const result = saved.slice();
  const pending = new Set(saved.keys());
  sent
    .filter((sentItem) => !_.isEmpty(getContent(list, sentItem)))
    .forEach((sentItem) => {
      const sentContent = getContent(list, sentItem);
      const find = (isSame) => [...pending].find((index) => isSame(getContent(list, saved[index]), sentContent, saved[index], sentItem));
      let index = find(_.isEqual);
      if (index === undefined) {
        index = find(list.isSame);
      }

      // new item
      if (index === undefined) {
        result.push(sentItem);
        return;
      }

      result[index] = list.update(saved[index], sentItem);
      pending.delete(index);
    });
  return result;
}

const getError = (list) => apiError.getError(list.errorCode, { property: list.property });

/**
 * Before save hook: don't allow an update to delete or to clear the items protected by the outbreak
 * An import keeps the saved items instead of being refused, since a file doesn't have to bring all of them
 * @param context
 * @param {Function} findOutbreak - Receives the outbreak id and returns a promise with the outbreak
 * @return {Promise<void>}
 */
const checkUpdate = function (context, findOutbreak) {
  const options = context.options || {};
  if (
    context.isNewInstance ||
    !context.currentInstance ||
    // a sync replicates the records as they are on the source
    options._sync
  ) {
    return Promise.resolve();
  }

  const person = context.currentInstance.toJSON();
  const isImport = options.platform === Platform.IMPORT;
  const affectedLists = lists.filter((list) => {
    const saved = getItems(list, person);
    return saved.length > 0 && (
      isChangedIndirectly(list, context.data) || (
        context.data[list.property] !== undefined &&
        (isImport || losesItems(list, saved, getItems(list, context.data)))
      )
    );
  });
  if (!affectedLists.length) {
    return Promise.resolve();
  }

  return findOutbreak(person.outbreakId)
    .then((outbreak) => {
      affectedLists
        .filter((list) => outbreak && outbreak[list.option])
        .forEach((list) => {
          if (!isImport || isChangedIndirectly(list, context.data)) {
            throw getError(list);
          }
          context.data[list.property] = keepSavedItems(list, getItems(list, person), getItems(list, context.data));
        });
    });
};

/**
 * Check that a merge keeps the items protected by the outbreak; repeated items can be kept only once
 * @param outbreak
 * @param {Array} people - Records that are merged
 * @param {Object} result - Data of the resulting record
 * @return {Object|undefined} Error
 */
const getMergeError = function (outbreak, people, result) {
  const list = lists.find((list) => outbreak[list.option] && losesItems(
    list,
    _.uniqWith(
      _.flatMap(people, (person) => getItems(list, person)),
      (first, second) => _.isEqual(getContent(list, first), getContent(list, second))
    ),
    getItems(list, result)
  ));
  return list && getError(list);
};

module.exports = {
  checkUpdate,
  getMergeError
};
