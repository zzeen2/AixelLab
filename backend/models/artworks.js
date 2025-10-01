const { DataTypes, Model } = require('sequelize');

class Artwork extends Model {
    static init(sequelize) {
        return super.init({
            id: { type: DataTypes.INTEGER, primaryKey: true, autoIncrement: true },
            title: { type: DataTypes.STRING(200), allowNull: false },
            description: { type: DataTypes.TEXT, allowNull: true },
            image_ipfs_uri: { type: DataTypes.STRING(500), allowNull: false },
            metadata_ipfs_uri: { type: DataTypes.STRING(500), allowNull: true },
            proposal_id: { type: DataTypes.INTEGER, allowNull: true },
            status: { type: DataTypes.ENUM('pending', 'reviewing', 'approved', 'rejected', 'voting', 'minted'), defaultValue: 'pending'},
            token_id: { type: DataTypes.INTEGER, allowNull: true },
            user_id_fk: { type: DataTypes.INTEGER, allowNull: true },
            creator: { type: DataTypes.STRING(42), allowNull: true },
            owner_address: { type: DataTypes.STRING(42), allowNull: true },
            contract_address: { type: DataTypes.STRING(42), allowNull: true },
            is_purchased: { type: DataTypes.BOOLEAN, defaultValue: false },
            purchase_date: { type: DataTypes.DATE, allowNull: true },
            purchase_transaction_hash: { type: DataTypes.STRING(66), allowNull: true }
        }, {
            sequelize,
            timestamps: true,
            modelName: 'Artwork',
            tableName: 'artworks',
            charset: 'utf8mb4',
            collate: 'utf8mb4_general_ci',
            indexes: [
                {
                    unique: true,
                    fields: ['token_id'],
                }
            ]
        });
    }

    static associate(models) {
        models.Artwork.belongsTo(models.User, { foreignKey: 'user_id_fk', targetKey: 'id' });
        models.Artwork.belongsTo(models.Proposal, { foreignKey: 'proposal_id', targetKey: 'id' });
    }
}

module.exports = Artwork;